// 供应商适配器「黄金样本」—— 第 0 步：冻结旧行为
// 用法：node scripts/test-adapters.mjs
//
// 目的：在把适配器收敛到「协议 + 采集引擎」之前，先把**今天的输出**冻结下来，
// 供一次性切换时机械验证新旧等价（见 docs/adr/0003-one-shot-protocol-cutover.md）。
//
// 本文件不改产品代码：
//   · electron 用 scripts/lib/electron-stub.mjs 替身（adapters/types.ts 已不再依赖它）
//   · 出网用**注入的 request 桩**（CollectContext.request），夹具按产品代码注释与
//     DESIGN.md §4 的实测记录手写 —— 这同时证明了 ADR-0001/0003 说的「接缝可替换」：
//     适配器不需要网络、不需要 electron 就能跑完整链路。
//   · 生产出网实现（src/main/request.ts）的契约在文件末尾 R 节单独验证。
//
// B1 收口后的结构：同一张声明表（adapters/protocols.ts）服务两种实例形态
//   ① 内置预设实例（builtin=true，source=官方接口）
//   ② 自定义实例（builtin=false，source=自定义接口）
// 两者对同一响应必须解析出同一个结果 —— 文件末尾 U 节逐条验证这一点。
// 代码实现的协议（MiniMax / opencode / claude / codex / copilot / qwen / volc）在 M、N 节。
//
// ✅ 身份与来路：声明式协议由工厂显式交给铸造（A~L 节逐条断言）；
//    代码适配器仍靠 collectAll 重盖，那一步在 S 节验证。
// ✅ 收口验收在 U 节：同一响应下内置实例与自定义实例的解析结果必须完全一致。
//    仍未覆盖的是**注册表一侧**：providers.ts / keystore.ts（凭据优先级、
//    buildAdapters 的路由、wrapForInstance 的实例绑定）—— 它们仍与 electron 绑在一起。
//
// ✅ 可信度已收口（ADR-0002）：错误 / 未配置快照不再声明来路（undefined），
//    ok 快照由 officialSnap / localSnap 显式盖章 —— 没有「省略即 official」的写法了。

import { loadTs, ELECTRON_STUB } from './lib/load-ts.mjs'

const alias = { electron: ELECTRON_STUB }

const { PROTOCOLS } = await loadTs('src/main/adapters/protocols.ts')
const { createProtocolAdapter } = await loadTs('src/main/adapters/protocol-adapter.ts')
const { minimaxAdapter } = await loadTs('src/main/adapters/minimax.ts')
const { officialSnap, errSnap: mintErr, identityOf } = await loadTs('src/main/adapters/engine.ts')

let pass = 0
let fail = 0

/**
 * 稳定序列化：对象键排序后再比较。
 * 本套件断言的是「内容」而不是键的插入顺序；同时保持 JSON 的语义 ——
 * 值为 undefined 的键会被省略（所以实现里的 `note: undefined` 不写成字段）。
 */
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    const keys = Object.keys(v).filter((k) => v[k] !== undefined)
    return `{${keys.sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`
  }
  return JSON.stringify(v) ?? 'undefined'
}

function eq(actual, expected, label) {
  const a = stable(actual)
  const e = stable(expected)
  if (a === e) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}\n      实际: ${a}\n      期望: ${e}`)
  }
}

// ─── 走查开关：开发者机器上若开着强制离线，本套件会全线失败，先摘掉 ──────────────
delete process.env.BALANCEDECK_FORCE_OFFLINE

const KEY = 'sk-golden'
const NOW = new Date('2026-09-19T02:00:00.000Z')
const AT = NOW.toISOString()
const DS = 'https://api.deepseek.com'
const KIMI = 'https://api.moonshot.cn'
const ZHIPU = 'https://open.bigmodel.cn'
const SF = 'https://api.siliconflow.cn'
const MM = 'https://api.minimaxi.com'

function makeCtx({ key = KEY, extras = {}, request, onKey, onSetKey } = {}) {
  return {
    now: NOW,
    getKey: async (id) => {
      onKey?.(id)
      return key
    },
    getExtra: async (k) => (k in extras ? extras[k] : null),
    setKey: async (id, v) => {
      onSetKey?.(id, v)
    },
    request
  }
}

/**
 * request 桩：按 URL 精确匹配，未覆盖的 URL 直接抛错（避免测试静默走别的分支）。
 * 返回的 list 记录每次调用，用来断言适配器到底请求了什么。
 */
function makeRequest(routes) {
  const list = []
  return {
    list,
    request: async (req) => {
      list.push(callProject(req.url, req.headers ?? {}))
      const r = routes.find((x) => x.url === req.url)
      if (!r) throw new TypeError(`fetch failed（本套件未覆盖的 URL: ${req.url}）`)
      if (r.throw) throw new TypeError(r.throw)
      return { status: r.status ?? 200, text: typeof r.body === 'string' ? r.body : JSON.stringify(r.body) }
    }
  }
}

function callProject(url, headers) {
  return {
    url,
    auth: headers.Authorization ?? headers.authorization ?? null,
    accept: headers.Accept ?? null
  }
}

/**
 * callProject 的「富投影」版：在原三字段之外**多记** method / body / contentType。
 *
 * 为什么要另起一个函数而**不是**给 callProject 加字段：
 * `inst.list` 的元素被 `expect.call` / `expect.calls` 做**全等**比较
 * （check() :196-197）。给 callProject 加键会让既有 A~U 段每一条请求断言变红 ——
 * 那不是「顺手」，是把既有套件的基线改了。既有投影一个字段都不动，
 * 依赖 POST 的适配器（Gemini / Antigravity / Codex 升级）改用这个版本。
 *
 * method 缺省投影成 'GET'：接缝把「不传 method」定义为 GET，适配器断言
 * 「我发的就是 POST」时不该关心调用方有没有显式写出来。
 */
function callProjectRich(req) {
  const headers = req.headers ?? {}
  const ctKey = Object.keys(headers).find((k) => k.toLowerCase() === 'content-type')
  return {
    ...callProject(req.url, headers),
    method: req.method ?? 'GET',
    contentType: ctKey ? headers[ctKey] : null,
    body: req.body ?? null
  }
}

/**
 * 与 makeRequest 行为**完全相同**（同 URL 精确匹配、未覆盖即抛），只是 list 里记的是富投影。
 * ⚠️ 路由仍**只按 url 匹配**：匹配逻辑一旦引入 body，既有段会因桩行为变化而变红。
 *
 * ⚠️ **本函数已有消费者**：Gemini（V 段）是第一个使用者；Antigravity（X 段）/
 * Codex 升级（Y 段）各自在拼 CollectContext 时也用它，而不是复制一遍这段桩。
 * 未使用的代码会腐烂，所以 `scripts/test-seam.mjs` 的 S7f/S7g 钉住了它的两条
 * 不变量（记的是富投影 / 路由仍只按 URL 匹配）。**若将来决定删掉它，
 * 把那两条一并删掉** —— 别留一条永远绿的假护栏。
 */
function makeRichRequest(routes) {
  const list = []
  return {
    list,
    request: async (req) => {
      list.push(callProjectRich(req))
      const r = routes.find((x) => x.url === req.url)
      if (!r) throw new TypeError(`fetch failed（本套件未覆盖的 URL: ${req.url}）`)
      if (r.throw) throw new TypeError(r.throw)
      return { status: r.status ?? 200, text: typeof r.body === 'string' ? r.body : JSON.stringify(r.body) }
    }
  }
}

/** 只冻结「界面与托盘消费得到」的字段；updatedAt 不单列（与 dataAt 同源） */
function project(s) {
  return {
    status: s.status,
    quality: s.dataQuality ?? null,
    kind: s.kind ?? null,
    builtin: s.builtin ?? null,
    mark: s.mark ?? null,
    source: s.source ?? null,
    plan: s.plan ?? null,
    dataAt: s.dataAt ?? null,
    windows: s.windows ?? [],
    detail: s.detail ?? null,
    failureReason: s.failureReason ?? null
  }
}

// snap() 的默认值：kind 恒为 'balance'、builtin 恒为 true、quality 恒为 'official'。
// 期望值一律走这几个构造器，保证字段集完整（漏字段会变成假失败）。
const DEFAULTS = {
  quality: 'official',
  kind: 'balance',
  builtin: true,
  // 适配器层还没有 mark：它由 collectAll 按适配器元数据补给（见 S 节）
  mark: null,
  source: null,
  plan: null,
  dataAt: AT
}
const ok = (body = {}) => ({ status: 'ok', windows: [], detail: null, failureReason: null, ...DEFAULTS, ...body })
/**
 * 某一节（协议 + 实例类型）的期望构造器。
 * 身份（mark/builtin）与 source 都按实例推导 —— 这正是收口后适配器层就该给出的东西；
 * 其余字段由各用例显式写出，不做任何推导。
 */
const expectFor = (protocol, builtin) => ({
  ok: (body = {}) => ok({ mark: protocol, builtin, source: builtin ? '官方接口' : '自定义接口', ...body }),
  err: (detail) => ({ ...err(detail), mark: protocol, builtin }),
  nodata: (detail) => ({ ...nodata(detail), mark: protocol, builtin })
})
/** 错误快照：**两条路径在适配器层完全相同**（自定义路径同样自称 builtin=true，见文末缺陷） */
const err = (detail) => ({
  status: 'error',
  mark: null,
  quality: null, // ADR-0002：错误快照没有可声明的来路，不再默认 official
  kind: 'balance',
  builtin: true,
  source: null,
  plan: null,
  dataAt: AT,
  windows: [],
  detail,
  failureReason: detail
})
/** 未配置快照（nodata 没有 failureReason） */
const nodata = (detail) => ({
  status: 'nodata',
  mark: null,
  quality: null,
  kind: 'balance',
  builtin: true,
  source: null,
  plan: null,
  dataAt: AT,
  windows: [],
  detail,
  failureReason: null
})

async function check(label, { adapter, key = KEY, extras = {}, routes, expect }) {
  const inst = makeRequest(routes)
  const keyIds = []
  const snap = await adapter.collect(
    makeCtx({ key, extras, request: inst.request, onKey: (id) => keyIds.push(id) })
  )
  eq(project(snap), expect.snap, label)
  if (expect.call) eq(inst.list, [expect.call], `${label} · 请求`)
  if (expect.calls) eq(inst.list, expect.calls, `${label} · 请求序列`)
  if (expect.keyIds) eq(keyIds, expect.keyIds, `${label} · 凭据查询 id`)
  return snap
}

/** 内置预设实例：presetId = 预设 id（迁移时 id 沿用预设 id），baseUrl 取协议默认 */
const instBuiltin = (protocol, over = {}) => ({
  id: protocol,
  name: protocol,
  presetId: protocol,
  protocol,
  kind: PROTOCOLS[protocol].kind,
  baseUrl: PROTOCOLS[protocol].defaultBaseUrl,
  builtin: true,
  enabled: true,
  createdAt: AT,
  ...over
})
/** 自定义实例：presetId 空串 = 自定义 */
const instCustom = (protocol, over = {}) => ({
  id: `inst-${protocol}`,
  name: `${protocol} 自定义`,
  presetId: '',
  protocol,
  kind: PROTOCOLS[protocol].kind,
  baseUrl: PROTOCOLS[protocol].defaultBaseUrl,
  builtin: false,
  enabled: true,
  createdAt: AT,
  ...over
})
/** 声明式适配器：内置实例 / 自定义实例走的是同一个工厂 */
const builtinOf = (protocol, over) => createProtocolAdapter(PROTOCOLS[protocol], instBuiltin(protocol, over))
const customOf = (protocol, over) => createProtocolAdapter(PROTOCOLS[protocol], instCustom(protocol, over))

// ═══════════════════════════════════════════════════════════════════════════════
// A. DeepSeek · 内置适配器
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nA. DeepSeek · 内置实例（声明表 protocol=deepseek）')
const EA = expectFor('deepseek', true)


const DS_BODY = {
  is_available: true,
  balance_infos: [{ currency: 'CNY', total_balance: '88.50', granted_balance: '10.00', topped_up_balance: '78.50' }]
}
const DS_ROUTE = { url: `${DS}/user/balance`, body: DS_BODY }
const DS_CALL = { url: `${DS}/user/balance`, auth: `Bearer ${KEY}`, accept: 'application/json' }
const DS_WINDOW = { name: '账户余额', used: 88.5, unit: 'cny', note: '赠送余额 ¥10.00' }
const DS_AUTH_OFFICIAL =
  '此 key 在官方 api.deepseek.com 无效：请到 platform.deepseek.com 重新生成完整 key（sk- 开头）；若使用中转/聚合平台，请在设置的 Base URL 中填写平台地址'
const DS_AUTH_MIRROR = '鉴权失败（401）：请核对该平台的 Key 与 Base URL'
const KIMI_AUTH_OFFICIAL =
  '鉴权失败（401）：此 key 在官方 api.moonshot.cn 无效；若使用中转平台，请在设置的 Base URL 中填写平台地址'

const dsBuiltin = await check('A1 正常响应：余额 + 赠送余额说明', {
  adapter: builtinOf('deepseek'),
  routes: [DS_ROUTE],
  expect: { snap: EA.ok({ source: '官方接口',  windows: [DS_WINDOW] }), call: DS_CALL }
})

await check('A2 is_available=false：追加「账户不可用」', {
  adapter: builtinOf('deepseek'),
  routes: [{ url: `${DS}/user/balance`, body: { ...DS_BODY, is_available: false } }],
  expect: { snap: EA.ok({ source: '官方接口',  windows: [{ ...DS_WINDOW, note: '赠送余额 ¥10.00 · 账户不可用' }] }) }
})

const ds401 = await check('A3 401（官方域名）：点名 platform.deepseek.com 与中转站指引', {
  adapter: builtinOf('deepseek'),
  routes: [{ url: `${DS}/user/balance`, status: 401, body: { error: 'unauthorized' } }],
  expect: {
    snap: EA.err(
      '此 key 在官方 api.deepseek.com 无效：请到 platform.deepseek.com 重新生成完整 key（sk- 开头）；若使用中转/聚合平台，请在设置的 Base URL 中填写平台地址'
    )
  }
})

await check('A4 401（中转 Base URL）：给平台核对指引，而不是官方公告', {
  adapter: builtinOf('deepseek', { baseUrl: 'https://mirror.example.com' }),
  routes: [{ url: 'https://mirror.example.com/user/balance', status: 401, body: {} }],
  expect: { snap: EA.err('鉴权失败（401）：请核对该平台的 Key 与 Base URL') }
})

await check('A5 HTTP 500', {
  adapter: builtinOf('deepseek'),
  routes: [{ url: `${DS}/user/balance`, status: 500, body: {} }],
  expect: { snap: EA.err('HTTP 500') }
})

await check('A6 响应格式未识别（缺 total_balance）', {
  adapter: builtinOf('deepseek'),
  routes: [{ url: `${DS}/user/balance`, body: { balance_infos: [{ currency: 'CNY' }] } }],
  expect: { snap: EA.err('响应格式未识别') }
})

await check('A7 网络类错误：包成「请求失败:」', {
  adapter: builtinOf('deepseek'),
  routes: [{ url: `${DS}/user/balance`, throw: 'fetch failed' }],
  expect: { snap: EA.err('请求失败: fetch failed') }
})

const dsNoKey = await check('A8 未配置 key：nodata 且点名环境变量', {
  adapter: builtinOf('deepseek'),
  key: null,
  routes: [],
  expect: { snap: EA.nodata('未配置 API Key（可在设置中填写或设 DEEPSEEK_API_KEY）'), calls: [] }
})

await check('A9 Base URL 结尾斜杠容错', {
  adapter: builtinOf('deepseek', { baseUrl: `${DS}/` }),
  routes: [DS_ROUTE],
  expect: { snap: EA.ok({ source: '官方接口',  windows: [DS_WINDOW] }), call: DS_CALL }
})

// ═══════════════════════════════════════════════════════════════════════════════
// B. DeepSeek · 自定义协议（厂商协议 id 也是 'deepseek'）
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nB. DeepSeek · 自定义实例（同一张声明表）')
const EB = expectFor('deepseek', false)


const dsCustom = customOf('deepseek')

const b1 = await check('B1 同一响应：说明文案是「官方接口」，没有赠送余额', {
  adapter: dsCustom,
  routes: [DS_ROUTE],
  expect: { snap: EB.ok({ windows: [DS_WINDOW] }), call: DS_CALL }
})

const b2 = await check('B2 401：自定义路径的通用文案', {
  adapter: dsCustom,
  routes: [{ url: `${DS}/user/balance`, status: 401, body: {} }],
  expect: { snap: EB.err(DS_AUTH_OFFICIAL) }
})

await check('B3 404：自定义路径独有', {
  adapter: dsCustom,
  routes: [{ url: `${DS}/user/balance`, status: 404, body: {} }],
  expect: { snap: EB.err('端点不存在（HTTP 404）：请核对该供应商的协议与 API 地址') }
})

await check('B4 HTTP 500', {
  adapter: dsCustom,
  routes: [{ url: `${DS}/user/balance`, status: 500, body: {} }],
  expect: { snap: EB.err('HTTP 500') }
})

await check('B5 响应格式未识别：附带响应预览', {
  adapter: dsCustom,
  routes: [{ url: `${DS}/user/balance`, body: { balance_infos: [{ currency: 'CNY' }] } }],
  expect: { snap: EB.err('响应格式未识别') }
})

const b6 = await check('B6 未配置 key', {
  adapter: dsCustom,
  key: null,
  routes: [],
  expect: { snap: EB.nodata('未配置 API Key（在设置中编辑该供应商）'), calls: [] }
})

// 只有 generic 允许空地址（其余协议的 defaultBaseUrl 兜底），故这条独立于 B 节的 deepseek 构造器
const E_GENERIC = expectFor('generic', false)
await check('B7 未配置 API 地址（generic 无默认地址）', {
  adapter: customOf('generic', { baseUrl: '' }),
  routes: [],
  expect: { snap: E_GENERIC.err('未配置 API 地址（在设置中编辑该供应商）'), calls: [] }
})

// ═══════════════════════════════════════════════════════════════════════════════
// C. Kimi (Moonshot) · 内置
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nC. Kimi / Moonshot · 内置实例（protocol=moonshot）')
const EC = expectFor('moonshot', true)


const KIMI_BODY = { code: 0, data: { available_balance: '42.10', voucher_balance: '5.00', total_balance: '47.10' } }
const KIMI_PATH = `${KIMI}/v1/users/me/balance`
const KIMI_CALL = { url: KIMI_PATH, auth: `Bearer ${KEY}`, accept: 'application/json' }
const KIMI_WINDOW = { name: '账户余额', used: 42.1, unit: 'cny', note: '代金券 ¥5.00' }

const kimiBuiltin = await check('C1 正常响应：可用余额 + 代金券说明', {
  adapter: builtinOf('moonshot'),
  routes: [{ url: KIMI_PATH, body: KIMI_BODY }],
  expect: { snap: EC.ok({ source: '官方接口',  windows: [KIMI_WINDOW] }), call: KIMI_CALL }
})

await check('C2 无代金券：note 整个字段省略（不是空串）', {
  adapter: builtinOf('moonshot'),
  routes: [{ url: KIMI_PATH, body: { data: { available_balance: '42.10', voucher_balance: '0' } } }],
  expect: { snap: EC.ok({ source: '官方接口',  windows: [{ name: '账户余额', used: 42.1, unit: 'cny' }] }) }
})

await check('C3 401（官方域名）', {
  adapter: builtinOf('moonshot'),
  routes: [{ url: KIMI_PATH, status: 401, body: {} }],
  expect: {
    snap: EC.err('鉴权失败（401）：此 key 在官方 api.moonshot.cn 无效；若使用中转平台，请在设置的 Base URL 中填写平台地址')
  }
})

await check('C4 401（中转 Base URL）', {
  adapter: builtinOf('moonshot', { baseUrl: 'https://mirror.example.com' }),
  routes: [{ url: 'https://mirror.example.com/v1/users/me/balance', status: 401, body: {} }],
  expect: { snap: EC.err('鉴权失败（401）：请核对该平台的 Key 与 Base URL') }
})

await check('C5 响应格式未识别', {
  adapter: builtinOf('moonshot'),
  routes: [{ url: KIMI_PATH, body: { data: {} } }],
  expect: { snap: EC.err('响应格式未识别') }
})

await check('C6 未配置 key：点名 MOONSHOT_API_KEY', {
  adapter: builtinOf('moonshot'),
  key: null,
  routes: [],
  expect: { snap: EC.nodata('未配置 API Key（可在设置中填写或设 MOONSHOT_API_KEY）'), calls: [] }
})

// ═══════════════════════════════════════════════════════════════════════════════
// D. Moonshot · 自定义协议
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nD. Moonshot · 自定义实例')
const ED = expectFor('moonshot', false)


const moonshotCustom = customOf('moonshot')

const d1 = await check('D1 同一响应：解析与说明文案都与内置一致', {
  adapter: moonshotCustom,
  routes: [{ url: KIMI_PATH, body: KIMI_BODY }],
  expect: { snap: ED.ok({ windows: [KIMI_WINDOW] }), call: KIMI_CALL }
})

await check('D2 401（官方域名）：收口后用 moonshot 自己的文案', {
  adapter: moonshotCustom,
  routes: [{ url: KIMI_PATH, status: 401, body: {} }],
  expect: { snap: ED.err(KIMI_AUTH_OFFICIAL) }
})

// ═══════════════════════════════════════════════════════════════════════════════
// ED. 智谱 GLM · 内置
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nE. 智谱 GLM · 内置实例（protocol=zhipu）')
const EE = expectFor('zhipu', true)


const ZHIPU_PATH = `${ZHIPU}/api/paas/v4/users/me/balance`
const ZHIPU_CALL = { url: ZHIPU_PATH, auth: `Bearer ${KEY}`, accept: 'application/json' }
const ZHIPU_BODY = { code: 200, data: { total_balance: '66.60' } }

const zhipuBuiltin = await check('E1 正常响应：宽容解析 total_balance + 社区验证说明', {
  adapter: builtinOf('zhipu'),
  routes: [{ url: ZHIPU_PATH, body: ZHIPU_BODY }],
  expect: {
    snap: EE.ok({ source: '官方接口',  windows: [{ name: '账户余额', used: 66.6, unit: 'cny', note: '端点为社区验证版本' }] }),
    call: ZHIPU_CALL
  }
})

await check('E2 401', {
  adapter: builtinOf('zhipu'),
  routes: [{ url: ZHIPU_PATH, status: 401, body: {} }],
  expect: { snap: EE.err('鉴权失败（401）：API Key 无效') }
})

await check('E3 响应格式未识别：附带响应预览', {
  adapter: builtinOf('zhipu'),
  routes: [{ url: ZHIPU_PATH, body: { code: 200, data: {} } }],
  expect: { snap: EE.err(`响应格式未识别：${JSON.stringify({ code: 200, data: {} }).slice(0, 160)}`) }
})

await check('E4 未配置 key：点名 ZHIPUAI_API_KEY', {
  adapter: builtinOf('zhipu'),
  key: null,
  routes: [],
  expect: { snap: EE.nodata('未配置 API Key（可在设置中填写或设 ZHIPUAI_API_KEY）'), calls: [] }
})

// 优先级探针：内置 CANDIDATE_KEYS 把 'balance' 排在 'total_balance' 前面
const ZHIPU_BOTH = { code: 200, data: { balance: '11.11', total_balance: '99.99' } }
const zhipuBothBuiltin = await check('E5 双字段探针：内置取 balance（11.11）', {
  adapter: builtinOf('zhipu'),
  routes: [{ url: ZHIPU_PATH, body: ZHIPU_BOTH }],
  expect: { snap: EE.ok({ source: '官方接口',  windows: [{ name: '账户余额', used: 11.11, unit: 'cny', note: '端点为社区验证版本' }] }) }
})

// ═══════════════════════════════════════════════════════════════════════════════
// F. 智谱 GLM · 自定义协议
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nF. 智谱 GLM · 自定义实例')
const EF = expectFor('zhipu', false)


const zhipuCustom = customOf('zhipu')

const f1 = await check('F1 同一响应：说明文案是「官方接口」', {
  adapter: zhipuCustom,
  routes: [{ url: ZHIPU_PATH, body: ZHIPU_BODY }],
  expect: {
    snap: EF.ok({ windows: [{ name: '账户余额', used: 66.6, unit: 'cny', note: '端点为社区验证版本' }] }),
    call: ZHIPU_CALL
  }
})

const f2 = await check('F2 双字段探针：收口后与内置取同一个数（balance → 11.11）', {
  adapter: zhipuCustom,
  routes: [{ url: ZHIPU_PATH, body: ZHIPU_BOTH }],
  expect: {
    snap: EF.ok({ windows: [{ name: '账户余额', used: 11.11, unit: 'cny', note: '端点为社区验证版本' }] })
  }
})

await check('F3 401：自定义路径的通用文案', {
  adapter: zhipuCustom,
  routes: [{ url: ZHIPU_PATH, status: 401, body: {} }],
  expect: { snap: EF.err('鉴权失败（HTTP 401）：请核对该供应商的 Key 与 API 地址') }
})

// ═══════════════════════════════════════════════════════════════════════════════
// G / H. 硅基流动
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nG. 硅基流动 · 内置实例（protocol=siliconflow）')
const EG = expectFor('siliconflow', true)


const SF_PATH = `${SF}/v1/user/info`
const SF_CALL = { url: SF_PATH, auth: `Bearer ${KEY}`, accept: 'application/json' }
const SF_BODY = { code: 200, data: { chargeBalance: '7.00', totalBalance: '120.50' } }
const SF_WINDOW = { name: '账户余额', used: 120.5, unit: 'cny', note: '官方接口' }

const sfBuiltin = await check('G1 正常响应：优先 totalBalance', {
  adapter: builtinOf('siliconflow'),
  routes: [{ url: SF_PATH, body: SF_BODY }],
  expect: { snap: EG.ok({ source: '官方接口',  windows: [SF_WINDOW] }), call: SF_CALL }
})

await check('G2 401', {
  adapter: builtinOf('siliconflow'),
  routes: [{ url: SF_PATH, status: 401, body: {} }],
  expect: { snap: EG.err('鉴权失败（401）：API Key 无效') }
})

await check('G3 响应格式未识别：附带响应预览', {
  adapter: builtinOf('siliconflow'),
  routes: [{ url: SF_PATH, body: { data: {} } }],
  expect: { snap: EG.err(`响应格式未识别：${JSON.stringify({ data: {} }).slice(0, 160)}`) }
})

console.log('\nH. 硅基流动 · 自定义实例')
const EH = expectFor('siliconflow', false)


const sfCustom = customOf('siliconflow')

const h1 = await check('H1 同一响应：与内置一致', {
  adapter: sfCustom,
  routes: [{ url: SF_PATH, body: SF_BODY }],
  expect: { snap: EH.ok({ windows: [SF_WINDOW] }), call: SF_CALL }
})

// ═══════════════════════════════════════════════════════════════════════════════
// I ~ L. 只在自定义协议里存在的四家
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nI. SiliconFlow 国际（protocol=siliconflow-intl）')
const EI = expectFor('siliconflow-intl', false)


await check('I1 无 currency 字段时按协议回落 USD', {
  adapter: customOf('siliconflow-intl'),
  routes: [{ url: 'https://api.siliconflow.com/v1/user/info', body: { data: { totalBalance: '30.00' } } }],
  expect: { snap: EI.ok({ windows: [{ name: '账户余额', used: 30, unit: 'usd', note: '官方接口' }] }) }
})

console.log('\nJ. OpenRouter（protocol=openrouter）')
const EJ = expectFor('openrouter', false)


await check('J1 额度减已用（total_credits - total_usage）', {
  adapter: customOf('openrouter'),
  routes: [{ url: 'https://openrouter.ai/api/v1/credits', body: { data: { total_credits: 50, total_usage: 12.5 } } }],
  expect: { snap: EJ.ok({ windows: [{ name: '账户余额', used: 37.5, unit: 'usd', note: '官方接口' }] }) }
})

console.log('\nK. OpenAI 计费（protocol=openai-billing）')
const EK = expectFor('openai-billing', false)


await check('K1 返回的是额度而非余额：used=0、limit=hard_limit_usd', {
  adapter: customOf('openai-billing'),
  routes: [{ url: 'https://api.openai.com/v1/dashboard/billing/subscription', body: { hard_limit_usd: 120 } }],
  expect: {
    snap: EK.ok({
      windows: [{ name: '账户额度', used: 0, limit: 120, unit: 'usd', note: '官方计费接口（不含已用量）' }]
    })
  }
})

console.log('\nL. 通用 JSON（protocol=generic）')
const EL = expectFor('generic', false)


await check('L1 用完整 URL，说明文案是「自定义接口」', {
  adapter: customOf('generic', { baseUrl: 'https://api.example.com/custom/balance' }),
  routes: [{ url: 'https://api.example.com/custom/balance', body: { data: { balance: '12.00', currency: 'CNY' } } }],
  expect: { snap: EL.ok({ windows: [{ name: '账户余额', used: 12, unit: 'cny', note: '自定义接口' }] }) }
})

// ═══════════════════════════════════════════════════════════════════════════════
// M. MiniMax · 内置（含旧平台备用端点）
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nM. MiniMax · 代码适配器（src/main/adapters/minimax.ts）')

// 代码适配器（基座）自己声明 kind/builtin，但**不声明 mark**：mark 是实例派生的，
// 由实例绑定层补（见 N 节）。这正是「身份必填」之后代码适配器该有的样子。
const EM = {
  ok: (body = {}) => ok({ kind: 'token', mark: null, ...body }),
  err: (detail) => ({ ...err(detail), kind: 'token', mark: null })
}

const MM_PATH = `${MM}/v1/token_plan/remains`
const MM_CALL = { url: MM_PATH, auth: `Bearer ${KEY}`, accept: 'application/json' }
const MM_BODY = { base_resp: { status_code: 0 }, total: 100, remain: 40 }
const MM_WINDOW = { name: 'Token Plan', used: 60, limit: 100, unit: 'request', note: '剩余 40' }

const mmBuiltin = await check('M1 主路径：total/remain → Token Plan 窗口 + plan 字段', {
  adapter: minimaxAdapter,
  extras: { 'baseUrl:minimax': MM },
  routes: [{ url: MM_PATH, body: MM_BODY }],
  expect: { snap: EM.ok({ plan: 'Token Plan', windows: [MM_WINDOW] }), call: MM_CALL }
})

await check('M2 401', {
  adapter: minimaxAdapter,
  extras: { 'baseUrl:minimax': MM },
  routes: [{ url: MM_PATH, status: 401, body: {} }],
  expect: { snap: EM.err('鉴权失败（401）：API Key 无效') }
})

await check('M3 主路径只给金额 → 余额窗口（无说明、无 plan）', {
  adapter: minimaxAdapter,
  extras: { 'baseUrl:minimax': MM },
  routes: [{ url: MM_PATH, body: { base_resp: { status_code: 0 }, money: '8.80' } }],
  expect: { snap: EM.ok({ windows: [{ name: '账户余额', used: 8.8, unit: 'cny' }] }) }
})

await check('M4 主路径无数据 + 有 groupId → 回落旧接口（两次请求）', {
  adapter: minimaxAdapter,
  extras: { 'baseUrl:minimax': MM, minimaxGroupId: 'g-1' },
  routes: [
    { url: MM_PATH, body: { base_resp: { status_code: 1, status_msg: 'no plan' } } },
    { url: `${MM}/v1/query_balance?group=g-1`, body: { money: '3.30' } }
  ],
  expect: {
    snap: EM.ok({ windows: [{ name: '账户余额', used: 3.3, unit: 'cny', note: '旧接口 query_balance' }] }),
    calls: [MM_CALL, { url: `${MM}/v1/query_balance?group=g-1`, auth: `Bearer ${KEY}`, accept: 'application/json' }]
  }
})

await check('M5 主路径无数据且无 groupId → 直接报错', {
  adapter: minimaxAdapter,
  extras: { 'baseUrl:minimax': MM },
  routes: [{ url: MM_PATH, body: { base_resp: { status_code: 1, status_msg: 'no plan' } } }],
  expect: { snap: EM.err('Token Plan 接口无可用数据') }
})

// ═══════════════════════════════════════════════════════════════════════════════
// N. 实例绑定（adapters/bind-instance.ts）与声明表边界
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nN. 实例绑定与声明表边界')

const { bindInstance, allowLegacyGlobalFor } = await loadTs('src/main/adapters/bind-instance.ts')
const { opencodeAdapter } = await loadTs('src/main/adapters/opencode.ts')

/** 代码协议的实例（这些协议不在声明表里，实例字面量手写） */
const codeInst = (over) => ({
  id: 'inst-code',
  name: '代码协议实例',
  presetId: '',
  protocol: 'minimax',
  kind: 'token',
  baseUrl: MM,
  builtin: false,
  enabled: true,
  createdAt: AT,
  ...over
})

// N1：适配器字段上的身份（mark 是实例派生的：内置用预设 id、自定义用协议 id）
const ocBound = bindInstance(opencodeAdapter, codeInst({
  id: 'opencode', name: 'OpenCode Go', presetId: 'opencode', protocol: 'opencode-go',
  kind: 'coding', baseUrl: 'https://opencode.ai', builtin: true
}))
eq(
  { id: ocBound.id, name: ocBound.name, kind: ocBound.kind, builtin: ocBound.builtin, mark: ocBound.mark },
  { id: 'opencode', name: 'OpenCode Go', kind: 'coding', builtin: true, mark: 'opencode' },
  'N1 内置实例：mark = 预设 id（opencode），不是协议 id（opencode-go）'
)

// N2：快照身份也换成实例的；N3：凭据查询被重定向到实例 id
const mmBound = bindInstance(minimaxAdapter, codeInst({ id: 'inst-mm', name: '自定义 MiniMax' }))
const n2 = await check('N2 绑定后快照的 kind/builtin/mark 都是实例的', {
  adapter: mmBound,
  routes: [{ url: MM_PATH, body: MM_BODY }],
  expect: {
    snap: EM.ok({ builtin: false, mark: 'minimax', plan: 'Token Plan', windows: [MM_WINDOW] }),
    call: MM_CALL,
    keyIds: ['inst-mm']
  }
})
// project() 只投影界面消费的字段，id/name 单独断言
eq({ id: n2.id, name: n2.name }, { id: 'inst-mm', name: '自定义 MiniMax' }, 'N2b 快照的 id/name 也换成实例身份')

// N4：setKey 必须透传 —— 基座回写凭据（cookie 自愈）依赖它
let wrote = null
const probeBase = {
  id: 'probe',
  name: 'Probe',
  kind: 'balance',
  builtin: true,
  collect: async (c) => {
    await c.setKey?.('probe', 'v')
    return officialSnap(identityOf(probeBase), c)
  }
}
const probeBound = bindInstance(probeBase, codeInst({ id: 'inst-p', protocol: 'probe' }))
await probeBound.collect(
  makeCtx({
    request: async () => ({ status: 200, text: '{}' }),
    onSetKey: (id, v) => (wrote = `${id}=${v}`)
  })
)
eq(wrote, 'probe=v', 'N4 setKey 透传：基座回写凭据能到达外层（旧实现漏了这一项，cookie 自愈失效）')

// N3b：opencodeKeys 特例 —— 通用绑定步骤里躺着一家供应商的私有键名（报告 C7/F8 记的就是它）。
// 断言它现在至少**被覆盖**：基座请求该键时，实例 key 被包装成单元素 JSON 数组。
let multiKeySeen = null
const multiKeyBase = {
  id: 'multi',
  name: 'Multi',
  kind: 'coding',
  builtin: true,
  collect: async (c) => {
    multiKeySeen = await c.getKey('opencodeKeys')
    return officialSnap(identityOf(multiKeyBase), c)
  }
}
await bindInstance(multiKeyBase, codeInst({ id: 'inst-oc', protocol: 'opencode-go' })).collect(
  makeCtx({ key: 'sk-own-key', request: async () => ({ status: 200, text: '{}' }) })
)
eq(multiKeySeen, '["sk-own-key"]', 'N3b opencodeKeys 特例：实例 key 被包装成单元素数组（多账号协议）')

// ── N3c~N3h：OpenCode 的全局单例凭据在实例绑定层的命名空间重定向 ─────────────
//
// 判据必须是「每个键各自的返回值」：共享 makeCtx 只有一个 key，重定向写错了也看不出来。
// 下面这个 ctx 按 id 返回不同值，才能断言「私有键优先 / 单实例回退旧全局 / 多实例切断」。
function makeScopedCtx({ keys = {}, extras = {}, onSetKey } = {}) {
  return {
    now: NOW,
    getKey: async (id) => (id in keys ? keys[id] : null),
    getExtra: async (k) => (k in extras ? extras[k] : null),
    setKey: async (id, v) => onSetKey?.(id, v),
    request: async () => ({ status: 200, text: '{}' })
  }
}

/** 用一个探针基座读一组键；返回值的顺序就是 ops 的顺序 */
async function readScoped({ ctx, ops, opts, instanceId = 'inst-oc' }) {
  const out = []
  const probe = {
    id: 'scope',
    name: 'Scope',
    kind: 'coding',
    builtin: true,
    collect: async (c) => {
      for (const [op, arg] of ops) {
        if (op === 'getKey') out.push(await c.getKey(arg))
        else if (op === 'getExtra') out.push(await c.getExtra(arg))
        else if (op === 'setKey') await c.setKey?.(arg, 'NEW')
      }
      return officialSnap(identityOf({ id: 'scope', name: 'Scope', kind: 'coding', builtin: true }), c)
    }
  }
  await bindInstance(probe, codeInst({ id: instanceId, protocol: 'opencode-go' }), opts).collect(ctx)
  return out
}

const OC_OPS = [
  ['getKey', 'opencodeCookie'],
  ['getExtra', 'opencodeWorkspaceId'],
  ['getExtra', 'opencodeActive'],
  ['getKey', 'opencodeKeys']
]
const legacyStore = {
  keys: { opencodeCookie: 'auth=legacy', opencodeKeys: '["legacy-key"]' },
  extras: { opencodeWorkspaceId: 'wrk_legacy', opencodeActive: '2' }
}
const ownStore = {
  keys: { 'inst-oc': 'sk-own', 'inst-oc:opencodeCookie': 'auth=own' },
  extras: { 'provider:inst-oc:opencodeWorkspaceId': 'wrk_own', 'provider:inst-oc:opencodeActive': '1' }
}

eq(
  await readScoped({
    ctx: makeScopedCtx({
      keys: { ...legacyStore.keys, ...ownStore.keys },
      extras: { ...legacyStore.extras, ...ownStore.extras }
    }),
    ops: OC_OPS
  }),
  ['auth=own', 'wrk_own', '1', '["sk-own"]'],
  'N3c 实例私有值优先：cookie / workspace / active / key 包全部读私有命名空间'
)
eq(
  await readScoped({ ctx: makeScopedCtx(legacyStore), ops: OC_OPS }),
  ['auth=legacy', 'wrk_legacy', '2', '["legacy-key"]'],
  'N3d 单实例（未传 opts）：私有值缺失时回退旧全局值'
)
eq(
  await readScoped({ ctx: makeScopedCtx(legacyStore), ops: OC_OPS, opts: { allowLegacyGlobal: false } }),
  [null, null, null, null],
  'N3e 多实例：旧全局 cookie / workspace / active / 多 key 包一律切断（绝不把 A 的会话给 B）'
)
eq(
  await readScoped({
    ctx: makeScopedCtx({ keys: { 'inst-oc': 'sk-own' } }),
    ops: [['getKey', 'opencodeKeys']],
    opts: { allowLegacyGlobal: false }
  }),
  ['["sk-own"]'],
  'N3e2 多实例仍可用自己的 key（只是不落全局数组）'
)

let setKeySeen = null
await readScoped({
  ctx: makeScopedCtx({ onSetKey: (id, v) => (setKeySeen = `${id}=${v}`) }),
  ops: [['setKey', 'opencodeCookie']]
})
eq(setKeySeen, 'inst-oc:opencodeCookie=NEW', 'N3f setKey 重定向：自愈只写实例命名空间，永不覆盖旧全局键')

let scopeSeen = null
const scopeProbe = {
  id: 'scope',
  name: 'Scope',
  kind: 'coding',
  builtin: true,
  collect: async (c) => {
    scopeSeen = c.credentialScope
    return officialSnap(identityOf({ id: 'scope', name: 'Scope', kind: 'coding', builtin: true }), c)
  }
}
await bindInstance(scopeProbe, codeInst({ id: 'inst-oc', protocol: 'opencode-go' }), {
  allowLegacyGlobal: false
}).collect(makeScopedCtx())
eq(
  scopeSeen,
  { instanceId: 'inst-oc', allowLegacyGlobal: false },
  'N3g 绑定层填写 credentialScope（适配器据此判断能否回退）'
)

// 判据纯函数 + 路由接线（纯函数测得到算法，测不到「路由有没有把它传下去」）
eq(allowLegacyGlobalFor('opencode-go', [codeInst({ protocol: 'opencode-go' })]), true, 'N3h 同协议 1 个实例 → 允许回退')
eq(
  allowLegacyGlobalFor('opencode-go', [
    codeInst({ id: 'a', protocol: 'opencode-go' }),
    codeInst({ id: 'b', protocol: 'opencode-go' })
  ]),
  false,
  'N3h2 同协议 2 个实例 → 严格隔离'
)
eq(
  allowLegacyGlobalFor('opencode-go', [
    codeInst({ id: 'a', protocol: 'opencode-go' }),
    codeInst({ id: 'b', protocol: 'minimax' })
  ]),
  true,
  'N3h3 不同协议不算同一组'
)

const { buildAdapters: buildForScope, CODE_ADAPTERS } = await loadTs('src/main/adapters/index.ts')
const origMinimax = CODE_ADAPTERS.minimax
let wiredScope = null
CODE_ADAPTERS.minimax = {
  id: 'scope-wire',
  name: 'ScopeWire',
  kind: 'token',
  builtin: false,
  collect: async (c) => {
    wiredScope = c.credentialScope
    return officialSnap(identityOf({ id: 'w', name: 'W', kind: 'token', builtin: false }), c)
  }
}
try {
  await buildForScope([
    codeInst({ id: 'm1', protocol: 'minimax' }),
    codeInst({ id: 'm2', protocol: 'minimax' })
  ])[0].collect(makeScopedCtx())
  eq(wiredScope, { instanceId: 'm1', allowLegacyGlobal: false }, 'N3i 路由层真的把多实例判据传下去')
  await buildForScope([codeInst({ id: 'm3', protocol: 'minimax' })])[0].collect(makeScopedCtx())
  eq(wiredScope, { instanceId: 'm3', allowLegacyGlobal: true }, 'N3i2 单实例路由传 true（升级无感）')
} finally {
  CODE_ADAPTERS.minimax = origMinimax
}

// ── N3j：授权分区的命名（opencode-partition.ts）──────────────────────────────
// 共享分区是最隐蔽的串用：两个实例的 session cookie 由服务端每次响应轮换，
// 后到的请求覆盖前一个 → 另一个实例「刚授权就失效」。
const { LEGACY_AUTH_PARTITION, authPartitionFor } = await loadTs('src/main/opencode-partition.ts')
eq(authPartitionFor(), LEGACY_AUTH_PARTITION, 'N3j 无实例 id → 旧分区（诊断路径零改动）')
eq(authPartitionFor('opencode'), `${LEGACY_AUTH_PARTITION}:opencode`, 'N3j2 实例 id 拼在旧分区之后')
eq(
  authPartitionFor('inst:abc/def'),
  `${LEGACY_AUTH_PARTITION}:inst_abc_def`,
  'N3j3 清洗非法字符（多余冒号/斜杠会让 Electron 认成非法分区名）'
)
eq(authPartitionFor('inst:a') !== authPartitionFor('inst:b'), true, 'N3j4 不同实例必得不同分区（否则 session 互相覆盖）')

// ── N3k：读窗口时到底用哪个分区（resolveReadPartition）──────────────────────
// 纯命名测不到「有没有用对」：单实例要能继续用旧分区（升级无感），多实例绝不能。
// electron 的 session 用替身（scripts/lib/electron-stub.mjs 的 cookieState）。
console.log('\nN3k 分区选择（实例优先 / 单实例回退）')
{
  const { resolveReadPartition } = await loadTs('src/main/opencode-auth.ts', { alias })
  const { cookieState } = await import('./lib/electron-stub.mjs')
  const own = authPartitionFor('inst-oc')
  cookieState.byPartition = {}
  eq(await resolveReadPartition('inst-oc', true), LEGACY_AUTH_PARTITION, 'N3k 实例分区无会话 → 单实例回退旧分区')
  eq(await resolveReadPartition('inst-oc', false), own, 'N3k2 多实例绝不回退旧分区')
  cookieState.byPartition[own] = [{ name: 'auth', value: 'x', domain: 'opencode.ai' }]
  eq(await resolveReadPartition('inst-oc', true), own, 'N3k3 实例分区有会话 → 用实例分区')
  eq(await resolveReadPartition('inst-oc', false), own, 'N3k4 多实例仍用自己的分区')
  eq(await resolveReadPartition(undefined, false), LEGACY_AUTH_PARTITION, 'N3k5 无实例 id（诊断）→ 旧分区')
  cookieState.byPartition = {}
}

// N5~N7：声明表边界 —— MiniMax 为什么留在代码侧
eq(PROTOCOLS.minimax, undefined, 'N5 MiniMax 不在声明表里（旧平台备用端点与 base_resp 无法声明）')
eq(typeof minimaxAdapter.collect, 'function', 'N6 MiniMax 仍由代码适配器实现（M 节验证其行为）')
eq(
  Object.keys(PROTOCOLS).length,
  8,
  'N7 声明表恰好 8 条：deepseek / moonshot / zhipu / siliconflow / siliconflow-intl / openrouter / openai-billing / generic'
)

// ═══════════════════════════════════════════════════════════════════════════════
// T. 存储与注册表（store.ts + providers.ts + buildAdapters 路由）
//    —— 这一块此前完全在回归网之外：keystore 绑着 electron，providers 又绑着 keystore
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nT. 存储、注册表与路由')

const { createStore } = await loadTs('src/main/store.ts')
const providers = await loadTs('src/main/providers.ts')
const { buildAdapters } = await loadTs('src/main/adapters/index.ts')

const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import('node:fs')
const { tmpdir } = await import('node:os')
const { join: joinPath } = await import('node:path')

const tmp = mkdtempSync(joinPath(tmpdir(), 'bd-store-'))
/** 假加密：可逆的标记前缀，用来验证「磁盘上不出现明文」 */
const sealedCrypto = {
  available: () => true,
  encrypt: (plain) => 'SEALED:' + Buffer.from(plain, 'utf-8').toString('base64'),
  decrypt: (b64) => Buffer.from(b64.replace(/^SEALED:/, ''), 'base64').toString('utf-8')
}
const plainCrypto = { available: () => false, encrypt: () => '', decrypt: () => '' }

// ── 存储：往返与磁盘格式（version 1 与旧实现逐字兼容）──
const fileA = joinPath(tmp, 'secrets.bin')
const storeA = createStore({ filePath: () => fileA, crypto: sealedCrypto })
await storeA.setKey('deepseek', 'sk-secret-value')
eq(await storeA.getKey('deepseek'), 'sk-secret-value', 'T1 密文写入后能读回明文')
await storeA.setExtra('minimaxGroupId', 'g-42')
eq(await storeA.getExtra('minimaxGroupId'), 'g-42', 'T2 非敏感附加项明文往返')
{
  const raw = JSON.parse(readFileSync(fileA, 'utf-8'))
  eq(raw.version, 1, 'T3 磁盘格式版本为 1')
  eq(raw.extras.minimaxGroupId, 'g-42', 'T3b extras 明文存放')
  eq(readFileSync(fileA, 'utf-8').includes('sk-secret-value'), false, 'T3c 磁盘上不出现明文凭据')
}
await storeA.setKey('deepseek', '')
eq(await storeA.getKey('deepseek'), null, 'T4 写空串 = 删除该凭据')

const fileB = joinPath(tmp, 'fallback.bin')
const storeB = createStore({ filePath: () => fileB, crypto: plainCrypto })
await storeB.setKey('kimi', 'sk-fallback')
eq(await storeB.getKey('kimi'), 'sk-fallback', 'T5 加密不可用时走 plain: 兜底且仍能读回')
eq(readFileSync(fileB, 'utf-8').includes('plain:'), true, 'T5b 兜底条目带 plain: 前缀（便于识别）')

const fileC = joinPath(tmp, 'broken.bin')
writeFileSync(fileC, '{ 这不是 JSON', 'utf-8')
eq(
  await createStore({ filePath: () => fileC, crypto: sealedCrypto }).getExtra('anything'),
  null,
  'T6 文件损坏时重建为空而不是抛错'
)
writeFileSync(fileC, JSON.stringify({ version: 99, items: {} }), 'utf-8')
eq(
  await createStore({ filePath: () => fileC, crypto: sealedCrypto }).getKey('x'),
  null,
  'T6b 版本不符同样重建'
)

await storeA.setKey('zhipu', 'sk-restart')
eq(
  await createStore({ filePath: () => fileA, crypto: sealedCrypto }).getKey('zhipu'),
  'sk-restart',
  'T7 重新打开（模拟重启）后凭据仍在'
)

// ── 注册表：实例 CRUD ──
const regStore = createStore({ filePath: () => joinPath(tmp, 'registry.bin'), crypto: sealedCrypto })
providers.configureProviders(regStore)
// 显式写空表：否则会触发旧模型迁移，而迁移会探测真机文件（opencode auth.json / db）
await regStore.setExtra('providerInstances', '[]')

const ds1 = await providers.addInstance({ presetId: 'deepseek' })
eq(
  { presetId: ds1.presetId, protocol: ds1.protocol, kind: ds1.kind, builtin: ds1.builtin, baseUrl: ds1.baseUrl },
  { presetId: 'deepseek', protocol: 'deepseek', kind: 'balance', builtin: true, baseUrl: 'https://api.deepseek.com' },
  'T8 添加内置预设实例：身份与默认地址来自预设'
)
const ds2 = await providers.addInstance({ presetId: 'deepseek' })
eq(ds2.id !== ds1.id && ds2.presetId === 'deepseek', true, 'T9 同一预设可重复添加（各自 id、各自凭据）')

const customInst = await providers.addInstance({
  protocol: 'generic',
  name: '我的中转',
  baseUrl: 'https://x.test/v1/balance'
})
eq(
  {
    presetId: customInst.presetId,
    protocol: customInst.protocol,
    builtin: customInst.builtin,
    name: customInst.name,
    baseUrl: customInst.baseUrl
  },
  { presetId: '', protocol: 'generic', builtin: false, name: '我的中转', baseUrl: 'https://x.test/v1/balance' },
  'T10 添加自定义实例：presetId 空、builtin false'
)

const claudeInst = await providers.addInstance({ presetId: 'claude' })
const catalog = await providers.listCatalog()
eq(catalog.some((c) => c.key === 'preset:claude'), false, 'T11 已添加的 singleton 预设从目录消失')
eq(catalog.some((c) => c.key === 'preset:deepseek'), true, 'T11b 非 singleton 预设仍在目录里（可再加一条）')
eq(catalog.filter((c) => c.presetId === null).length, 9, 'T12 自定义协议目录 9 条（8 声明 + MiniMax）')

// ── 凭据来源优先级：saved > env > file > none ──
await regStore.setKey(ds1.id, 'sk-saved')
eq((await providers.instanceInfo(ds1)).credentialSource, 'saved', 'T13 设置里存了凭据 → saved')
const kimiInst = await providers.addInstance({ presetId: 'kimi' })
process.env.MOONSHOT_API_KEY = 'sk-from-env'
eq((await providers.instanceInfo(kimiInst)).credentialSource, 'env', 'T13b 其次环境变量 → env')
delete process.env.MOONSHOT_API_KEY
eq((await providers.instanceInfo(kimiInst)).credentialSource, 'none', 'T13c 都没有 → none')
eq((await providers.instanceInfo(claudeInst)).credentialSource, 'file', 'T13d 本机文件型数据源 → file')

// ── OpenCode 控制台凭据：实例命名空间与单实例回退（ProviderInfo 侧）──
//
// 与采集层同一个判据（allowLegacyGlobalFor）：设置页回显的 cookieHint 必须和适配器
// 实际读的那份一致，否则出现「设置页说已配置、采集却说没有」。
await regStore.setKey('opencodeCookie', 'auth=legacy')
await regStore.setExtra('opencodeWorkspaceId', 'wrk_legacy')
const ocA = await providers.addInstance({ presetId: 'opencode' })
const ocB = await providers.addInstance({ presetId: 'opencode' })
eq(
  (await providers.instanceInfo(ocA, { allowLegacyGlobal: true })).cookieHint,
  '已配置·gacy',
  'T13e 单实例：设置页仍回显旧全局 cookie 的尾 4 位'
)
eq(
  (await providers.instanceInfo(ocA, { allowLegacyGlobal: false })).cookieHint,
  undefined,
  'T13f 多实例：旧全局 cookie 不再回显到任何实例'
)
await regStore.setKey(`${ocA.id}:opencodeCookie`, 'auth=ownA')
await regStore.setExtra(`provider:${ocA.id}:opencodeWorkspaceId`, 'wrk_A')
eq(
  (await providers.instanceInfo(ocA, { allowLegacyGlobal: false })).cookieHint,
  '已配置·ownA',
  'T13g 实例私有 cookie 在隔离模式下仍然回显'
)
eq(
  (await providers.listProviders())
    .filter((p) => p.protocol === 'opencode-go')
    .map((p) => p.cookieHint),
  ['已配置·ownA', undefined],
  'T13h listProviders 自算判据：两个 OpenCode 实例 → B 不继承旧全局值'
)
// 还原注册表与全局键：后面的排序/删除断言按实例集合计数
await providers.removeInstance(ocA.id)
await providers.removeInstance(ocB.id)
eq(await regStore.getKey(`${ocA.id}:opencodeCookie`), null, 'T13i 删除实例时连同实例私有 cookie 清掉')
eq(await regStore.getExtra(`provider:${ocA.id}:opencodeWorkspaceId`), null, 'T13i2 实例私有 workspace 一并清掉')
await regStore.setKey('opencodeCookie', '')
await regStore.setExtra('opencodeWorkspaceId', '')

// ── 排序与删除 ──
await providers.reorderInstances([customInst.id, ds1.id])
eq(
  (await providers.listInstances()).map((i) => i.id).slice(0, 2),
  [customInst.id, ds1.id],
  'T14 拖拽排序：顺序即优先级'
)
await regStore.setExtra(`provider:${ds1.id}:baseUrl`, 'https://old.test')
await providers.removeInstance(ds1.id)
eq(await regStore.getKey(ds1.id), null, 'T15 删除实例时连同凭据一起清掉')
eq(await regStore.getExtra(`provider:${ds1.id}:baseUrl`), null, 'T15b 连同该实例的 extras 一起清掉')
eq((await providers.listInstances()).some((i) => i.id === ds1.id), false, 'T15c 实例从注册表移除')

// ── 路由：声明表 → 协议工厂；否则 → 代码适配器；都没有 → 通用兜底 ──
const routeInst = (over) => ({
  presetId: '',
  kind: 'balance',
  baseUrl: '',
  builtin: false,
  enabled: true,
  createdAt: AT,
  ...over
})
const built = buildAdapters([
  routeInst({ id: 'i-ds', name: 'DeepSeek', presetId: 'deepseek', protocol: 'deepseek', builtin: true, baseUrl: DS }),
  routeInst({ id: 'i-mm', name: 'MiniMax', presetId: 'minimax', protocol: 'minimax', kind: 'token', builtin: true, baseUrl: MM }),
  routeInst({ id: 'i-mm2', name: '自定义 MiniMax', protocol: 'minimax', kind: 'token', baseUrl: MM }),
  routeInst({ id: 'i-odd', name: '未知协议', protocol: 'something-else', baseUrl: 'https://odd.test' }),
  routeInst({ id: 'i-off', name: '禁用的', presetId: 'deepseek', protocol: 'deepseek', builtin: true, baseUrl: DS, enabled: false })
])
eq(built.map((a) => a.id), ['i-ds', 'i-mm', 'i-mm2', 'i-odd'], 'T16 禁用实例被跳过，顺序与注册表一致')
eq(
  built.map((a) => ({ id: a.id, kind: a.kind, builtin: a.builtin, mark: a.mark })),
  [
    { id: 'i-ds', kind: 'balance', builtin: true, mark: 'deepseek' },
    { id: 'i-mm', kind: 'token', builtin: true, mark: 'minimax' },
    { id: 'i-mm2', kind: 'token', builtin: false, mark: 'minimax' },
    { id: 'i-odd', kind: 'balance', builtin: false, mark: 'something-else' }
  ],
  'T17 路由只按协议决定（声明表 / 代码适配器 / 通用兜底）'
)

await check('T18 声明式实例走协议工厂（source 按实例身份）', {
  adapter: built[0],
  routes: [{ url: `${DS}/user/balance`, body: DS_BODY }],
  expect: { snap: EA.ok({ windows: [DS_WINDOW] }), call: DS_CALL }
})
await check('T19 代码协议实例走实例绑定（mark 取预设 id、source 留空）', {
  adapter: built[1],
  routes: [{ url: MM_PATH, body: MM_BODY }],
  expect: { snap: EM.ok({ mark: 'minimax', plan: 'Token Plan', windows: [MM_WINDOW] }), call: MM_CALL }
})
await check('T20 未知协议 → 通用宽容解析兜底（与旧 custom.ts 的 switch 默认分支一致）', {
  adapter: built[3],
  routes: [{ url: 'https://odd.test', body: { data: { balance: '5.00' } } }],
  expect: {
    snap: ok({
      mark: 'something-else',
      builtin: false,
      source: '自定义接口',
      windows: [{ name: '账户余额', used: 5, unit: 'cny', note: '自定义接口' }]
    }),
    call: { url: 'https://odd.test', auth: `Bearer ${KEY}`, accept: 'application/json' }
  }
})

// ── P1-4 多账户分组：注册表侧的归组 API（setInstanceGroup / sanitizeGroupId）──
//
// 为什么在这里：分组纯逻辑（groupNames / visibleIds / orderForDisplay）落在
// read-model.ts、由 test-read-model.mjs 守着；**注册表这一侧**（写盘 / 清洗 /
// 「无变化不写」守卫 / distinguishKey 的取值）只有本段能测 —— 它绑着 keystore，
// 纯 node 套件里唯一能拿到真 store 的地方就是 T 段的 regStore。
//
// 守的是三种「写错了不抛不红、只是功能悄悄没了」的形态：
//   · 去掉「无变化不写」守卫 → T21c 红（setExtra 是**无条件整文件重写**，一次按键一次全写）
//   · 去掉清洗 → T21a/b 红（控制字符会进 <option> 与 SVG；超长组名撑破标题栏）
//   · distinguishKey 写成裸 baseUrl → T21f 红（卡片名后缀从 host 退化成整条地址）
console.log('\nT-b. 多账户分组：归组写入（T21 · P1-4）')

const { sanitizeGroupId } = providers
eq(sanitizeGroupId('公司'), '公司', 'T21a 正常组名原样通过')
eq(sanitizeGroupId('  公司  '), '公司', 'T21b 两端空白被 trim（存进去的组名不带尾随空格）')
eq(sanitizeGroupId('公\n司\t'), '公司', 'T21c 控制字符被剥掉（\\n / \\t 会破坏 <option> 布局）')
eq(sanitizeGroupId('x'.repeat(40)).length, 32, 'T21d 超长组名截断到 32 字符')
// ⚠ 截断按 UTF-16 码元计数，emoji 占 2 个码元 —— 不补最后那道检查就会切出半个字符（U+FFFD）
eq(sanitizeGroupId('a'.repeat(31) + '😀'), 'a'.repeat(31), 'T21e 截断不切开代理对（不留半个 emoji）')
eq(sanitizeGroupId('😀😀'.repeat(20)).length, 32, 'T21e2 纯 emoji 组名也截到 32 码元且成对')

// 「无变化不写」：setExtra 是无条件整文件重写，所以守卫必须真的挡住重复写。
// 判据用**调用计数**（而不是比文件内容）—— 内容本来就没变，比内容是恒绿的门。
let setExtraCalls = 0
const realSetExtra = regStore.setExtra.bind(regStore)
regStore.setExtra = (...args) => {
  setExtraCalls++
  return realSetExtra(...args)
}
const grpInst = await providers.addInstance({ protocol: 'generic', name: '归组靶子' })
eq((await providers.listInstances()).find((i) => i.id === grpInst.id).groupId, '', 'T21f 新实例的 groupId 缺省为空串（.map() 归一化）')

setExtraCalls = 0
eq(await providers.setInstanceGroup(grpInst.id, '公司'), true, 'T21g 首次归组返回 true（有写入）')
eq(setExtraCalls, 1, 'T21g2 首次归组真的写了一次盘')
eq((await providers.listInstances()).find((i) => i.id === grpInst.id).groupId, '公司', 'T21h groupId 落盘后能读回')

setExtraCalls = 0
eq(await providers.setInstanceGroup(grpInst.id, '公司'), false, 'T21i 重复赋同一个组名返回 false')
eq(setExtraCalls, 0, 'T21i2 重复赋同一个组名**一次盘都不写**（守卫生效；否则是整文件重写）')
// 守卫要比的是**清洗后**的值：输入多带一个尾随空格时不该触发写盘
setExtraCalls = 0
eq(await providers.setInstanceGroup(grpInst.id, '  公司  '), false, 'T21j 只差空白也算无变化（清洗后再比）')
eq(setExtraCalls, 0, 'T21j2 只差空白不写盘')
setExtraCalls = 0
eq(await providers.setInstanceGroup(grpInst.id, ''), true, 'T21k 空串 = 移出分组（不是「无变化」）')
eq((await providers.listInstances()).find((i) => i.id === grpInst.id).groupId, '', 'T21k2 移出后读回空串')
eq(await providers.setInstanceGroup('不存在的实例', '公司'), false, 'T21l 未知实例 id 返回 false，不抛')
regStore.setExtra = realSetExtra

// distinguishKey：卡片名后缀的依据（ProviderInfo 层，ProviderSnapshot 刻意不加）
const dupA = await providers.addInstance({ protocol: 'generic', name: '同名', baseUrl: 'https://a.test/v1/balance' })
const dupB = await providers.addInstance({ protocol: 'generic', name: '同名', baseUrl: 'https://b.test:8443/v1' })
eq((await providers.instanceInfo(dupA)).distinguishKey, 'a.test', 'T21m distinguishKey 取 baseUrl 的 host')
eq((await providers.instanceInfo(dupB)).distinguishKey, 'b.test:8443', 'T21n 带端口也取对（正则切地址会在这里漏）')
eq(
  (await providers.instanceInfo(grpInst)).distinguishKey,
  '',
  'T21o baseUrl 为空 → 空串（读侧据此不加后缀，不造「(2)」假区分）'
)

rmSync(tmp, { recursive: true, force: true })

// ═══════════════════════════════════════════════════════════════════════════════
// 已收口的缺陷（留作防回归：谁把默认值加回去，这里就会红）
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\n─── 已收口的缺陷（防回归）───')

eq(project(b2).builtin, false, 'D1 已收口：自定义实例的错误快照 builtin=false（协议工厂显式交身份给铸造）')
eq(project(b6).builtin, false, 'D2 已收口：自定义实例的 nodata 快照 builtin=false（同上）')
eq(project(mmBuiltin).kind, 'token', "D3 已收口：MiniMax 代码适配器自己声明 kind='token'（铸造不再有默认值）")
eq(project(ds401).quality, null, 'D4 错误快照不再声明来路（ADR-0002 已落地：undefined，不再是 official）')
eq(project(ds401).detail, project(ds401).failureReason, 'D5 错误快照把同一句话塞进 detail 与 failureReason 两个字段')

console.log('  D1~D3 全部收口：铸造要求 id/name/kind/builtin 必填，没有默认值可被误用。')
console.log('  collectAll 因此退化成纯扇出 —— S 节验证它不再改动任何身份字段。')

// ═══════════════════════════════════════════════════════════════════════════════
// R. 生产出网实现（src/main/request.ts）与可达性记账（src/main/net.ts）
//    —— 适配器用的是注入桩，这里补上「真实那一半」的契约
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nR. 生产出网实现 src/main/request.ts + 可达性记账 src/main/net.ts')

const { request } = await loadTs('src/main/request.ts', { alias })
const net = await loadTs('src/main/net.ts', { alias })

/** 临时替换 globalThis.fetch；返回 restore */
function withFetch(fn) {
  const prev = globalThis.fetch
  globalThis.fetch = fn
  return () => (globalThis.fetch = prev)
}

{
  const restore = withFetch(async () => ({ status: 200, ok: true, text: async () => '{"ok":true}' }))
  try {
    const res = await request({ url: 'https://x.test/a', headers: { A: '1' } })
    eq(res, { status: 200, text: '{"ok":true}' }, 'R1 返回原始响应文本（解析交给引擎）')
  } finally {
    restore()
  }
}

{
  const restore = withFetch(async () => ({ status: 503, ok: false, text: async () => 'busy' }))
  try {
    // 拿到响应就算网络通：4xx/5xx 不抛错，也不计入离线
    const res = await request({ url: 'https://x.test/a', headers: {} })
    eq(res, { status: 503, text: 'busy' }, 'R2 HTTP 5xx 原样返回，不抛错（凭据/服务问题不算离线）')
  } finally {
    restore()
  }
}

{
  const restore = withFetch(async () => {
    throw new TypeError('fetch failed')
  })
  let thrown = null
  try {
    await request({ url: 'https://x.test/a', headers: {} })
  } catch (e) {
    thrown = e
  } finally {
    restore()
  }
  eq(thrown?.message, 'fetch failed', 'R3 网络类错误向上抛（由适配器包成「请求失败:」）')
}

{
  // 超时：fetch 永不返回，只尊重 abort 信号
  const restore = withFetch(
    (_url, init) =>
      new Promise((_res, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        )
      })
  )
  let thrown = null
  try {
    await request({ url: 'https://x.test/slow', headers: {}, timeoutMs: 5 })
  } catch (e) {
    thrown = e
  } finally {
    restore()
  }
  eq(thrown?.name, 'AbortError', 'R4 超时由 AbortController 中断（默认 12s，可覆盖）')
}

// 记账：连续 2 次网络类失败且期间无成功 → 判定离线；一次成功即恢复
{
  const abortErr = Object.assign(new Error('aborted'), { name: 'AbortError' })
  eq(net.isOffline(), false, 'R5 初始未判定离线')
  net.markNetResult(false, abortErr)
  eq(net.isOffline(), false, 'R6 单次失败还不算离线（阈值是 2 次）')
  net.markNetResult(false, abortErr)
  eq(net.isOffline(), true, 'R7 连续 2 次网络类失败 → 离线')
  net.markNetResult(true)
  eq(net.isOffline(), false, 'R8 一次成功即恢复在线')
  net.markNetResult(false, new Error('HTTP 401 unauthorized'))
  net.markNetResult(false, new Error('HTTP 401 unauthorized'))
  eq(net.isOffline(), false, 'R9 凭据/服务类错误不计入离线（只有网络类才算）')
}

// ═══════════════════════════════════════════════════════════════════════════════
// S. 并行采集与身份重盖（src/main/adapters/collect.ts）
//    —— 收口 D1~D3：适配器层的默认身份在这里被按适配器元数据改回真相
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nS. 并行采集 + 身份重盖（adapters/collect.ts）')

const { collectAll } = await loadTs('src/main/adapters/collect.ts')

// 传一个「一旦被调用就失败」的 request：假适配器不该碰网络
const offCtx = makeCtx({
  request: async () => {
    throw new Error('S 节的假适配器不应发起请求')
  }
})

/** 自定义实例：collect 走错误路径（铸造默认 builtin=true，必须被重盖） */
const fakeCustomErr = {
  id: 'inst-x',
  name: '自定义中转',
  kind: 'balance',
  builtin: false,
  mark: 'deepseek',
  collect: async (c) => mintErr(identityOf(fakeCustomErr), '鉴权失败（HTTP 401）', c)
}
/** 内置 Token 套餐：适配器声明 kind='token'，铸造默认却是 'balance' */
const fakeBuiltinToken = {
  id: 'minimax',
  name: 'MiniMax',
  kind: 'token',
  builtin: true,
  mark: 'minimax',
  collect: async (c) => officialSnap(identityOf(fakeBuiltinToken), c)
}
/** 直接抛异常的适配器：由 collectAll 兜成错误快照 */
const fakeThrows = {
  id: 'boom',
  name: '炸了的适配器',
  kind: 'coding',
  builtin: false,
  collect: async () => {
    throw new Error('内部异常')
  }
}

const collected = await collectAll([fakeCustomErr, fakeBuiltinToken, fakeThrows], offCtx)

eq(collected.length, 3, 'S1 三个适配器都有结果（单个失败不影响其他）')
eq(
  [collected[0].id, collected[1].id, collected[2].id],
  ['inst-x', 'minimax', 'boom'],
  'S2 结果顺序与传入顺序一致'
)
eq(project(collected[0]).builtin, false, 'S3 collectAll 不改身份：适配器声明的 builtin=false 原样保留')
eq(project(collected[0]).quality, null, 'S4 错误快照没有来路（ADR-0002）')
eq(project(collected[0]).status, 'error', 'S5 错误状态保持')
eq(project(collected[0]).mark, 'deepseek', 'S6 mark 取适配器元数据')
eq(project(collected[1]).kind, 'token', "S7 collectAll 不改身份：适配器声明的 kind='token' 原样保留")
eq(project(collected[1]).quality, 'official', 'S8 ok 快照的来路由适配器显式声明（不再是省略得来）')
eq(project(collected[2]).status, 'error', 'S9 抛异常的适配器被兜成错误快照')
eq(project(collected[2]).builtin, false, 'S10 抛异常路径：兜底快照取适配器自己的身份（builtin=false）')
eq(project(collected[2]).detail, '内部异常', 'S11 异常消息进入 detail 与 failureReason')
eq(project(collected[2]).failureReason, '内部异常', 'S12 failureReason 与 detail 一致')

const withOwnMark = {
  id: 'm1',
  name: 'M1',
  kind: 'balance',
  builtin: true,
  mark: 'from-adapter',
  collect: async (c) => officialSnap({ ...identityOf(withOwnMark), mark: 'from-snapshot' }, c)
}
eq((await collectAll([withOwnMark], offCtx))[0].mark, 'from-snapshot', 'S13 快照自带 mark 时优先（s.mark ?? a.mark）')

// ═══════════════════════════════════════════════════════════════════════════════
// 收口验收：同一响应、内置实例与自定义实例必须**解析出同一个结果**
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\n─── 收口验收：同一响应下两条实例路径的一致性 ───')

// 只看「从响应里解析出来的东西」：status / quality / windows / detail。
// source / builtin / mark 本来就该按实例身份不同（内置=官方接口，自定义=自定义接口）。
const PARSED_FIELDS = ['status', 'quality', 'windows', 'detail']
function parsedDiff(a, b) {
  const pa = project(a)
  const pb = project(b)
  return PARSED_FIELDS.filter((k) => JSON.stringify(pa[k]) !== JSON.stringify(pb[k]))
}

const PAIRS = [
  ['DeepSeek 正常响应', dsBuiltin, b1],
  ['DeepSeek 双字段探针', dsBuiltin, b1],
  ['Kimi 正常响应', kimiBuiltin, d1],
  ['智谱 正常响应', zhipuBuiltin, f1],
  ['智谱 双字段探针', zhipuBothBuiltin, f2],
  ['硅基流动 正常响应', sfBuiltin, h1]
]

for (const [vendor, a, b] of PAIRS) {
  eq(parsedDiff(a, b), [], `U ${vendor}：内置与自定义解析结果一致`)
}

// 身份与来路按实例推导 —— 这正是旧实现做不到的那件事
eq(project(dsBuiltin).source, '官方接口', 'U7 内置实例：source = 官方接口')
eq(project(b1).source, '自定义接口', 'U8 自定义实例：source = 自定义接口')
eq(project(dsBuiltin).mark, 'deepseek', 'U9 内置实例 mark = 预设 id')
eq(project(b1).mark, 'deepseek', 'U10 自定义实例 mark = 协议 id（同一协议 id，故与上面同值）')
eq(project(dsBuiltin).builtin, true, 'U11 内置实例 builtin = true')
eq(project(b1).builtin, false, 'U12 自定义实例 builtin = false')
eq({ id: b1.id, name: b1.name }, { id: 'inst-deepseek', name: 'deepseek 自定义' }, 'U12b 快照 id/name 取实例身份')

// 未配置凭据的文案仍按实例身份区分（内置点名环境变量，自定义给编辑指引）
eq(
  project(dsNoKey).detail,
  '未配置 API Key（可在设置中填写或设 DEEPSEEK_API_KEY）',
  'U13 内置实例的未配置提示点名环境变量'
)
eq(project(b6).detail, '未配置 API Key（在设置中编辑该供应商）', 'U14 自定义实例给编辑指引')

// ═══════════════════════════════════════════════════════════════════════════════
// V. Gemini Code Assist（代码适配器 · src/main/adapters/gemini.ts）
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nV. Gemini Code Assist（代码适配器）')

// ── V 段夹具 ─────────────────────────────────────────────────────────────────
// 来源：字段名与类型逐字取自 google-gemini/gemini-cli（Apache-2.0）
//   packages/core/src/code_assist/types.ts 的 BucketInfo / LoadCodeAssistResponse
// 单桶样本取自 gemini-cli issue #27363 的真实返回（100% 时 remainingAmount 被省略）
// ⚠️ 「quota」作为数组键的写法来自第三方实现（hermes-quota-plugin, MIT），
//    与官方类型定义矛盾 —— 作为宽容回落的兼容夹具，非官方契约。
// ⚠️ 凭据字面量红线（keystore.ts:6）：下面全是明显假的占位，不得换成真值。

const { geminiAdapter, geminiHome } = await loadTs('src/main/adapters/gemini.ts')

const GEMINI_HOST = 'https://cloudcode-pa.googleapis.com'
const GEMINI_LOAD = `${GEMINI_HOST}/v1internal:loadCodeAssist`
const GEMINI_QUOTA = `${GEMINI_HOST}/v1internal:retrieveUserQuota`
const GEMINI_TOKEN = 'https://oauth2.googleapis.com/token'
const GEMINI_PROJECT = 'gen-lang-client-abc123' // 形状仿 cloudaicompanionProject
const GEMINI_FAKE_AT = 'ya29.fake-access-token-for-tests'
const GEMINI_FAKE_RT = 'fake-refresh-token-for-tests'
const GEMINI_FAKE_CREDS = {
  access_token: GEMINI_FAKE_AT,
  refresh_token: GEMINI_FAKE_RT,
  expiry_date: Date.now() + 3600_000,
  client_id: 'fake-client-id-for-tests',
  client_secret: 'fake-client-secret-for-tests'
}
const GEMINI_REFRESHED_AT = 'ya29.refreshed-access-token-for-tests'

const GEMINI_LOAD_BODY = JSON.stringify({
  metadata: { ideType: 'IDE_UNSPECIFIED', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI' }
})
const GEMINI_QUOTA_BODY = JSON.stringify({ project: GEMINI_PROJECT })
const GEMINI_AUTH = `Bearer ${GEMINI_FAKE_AT}`
const V_LOAD_CALL = {
  url: GEMINI_LOAD,
  auth: GEMINI_AUTH,
  accept: 'application/json',
  method: 'POST',
  contentType: 'application/json',
  body: GEMINI_LOAD_BODY
}
const V_QUOTA_CALL = {
  url: GEMINI_QUOTA,
  auth: GEMINI_AUTH,
  accept: 'application/json',
  method: 'POST',
  contentType: 'application/json',
  body: GEMINI_QUOTA_BODY
}

/** loadCodeAssist：Standard 档 + 已绑定配额项目（happy path） */
const GEMINI_LOAD_OK = {
  currentTier: { id: 'standard-tier', name: 'Standard', isDefault: true, hasOnboardedPreviously: true },
  allowedTiers: [{ id: 'standard-tier', name: 'Standard', isDefault: true }],
  ineligibleTiers: null,
  cloudaicompanionProject: GEMINI_PROJECT
}

/** retrieveUserQuota：真实样本（100%，remainingAmount 缺失） */
const GEMINI_BUCKET_FULL = {
  resetTime: '2026-05-23T02:48:06Z',
  tokenType: 'REQUESTS',
  modelId: 'gemini-3.1-pro-preview',
  remainingFraction: 1
}
const gBucket = (modelId, frac, resetTime) => ({ resetTime, tokenType: 'REQUESTS', modelId, remainingFraction: frac })
const V_WIN_FULL = {
  name: 'gemini-3.1-pro-preview',
  used: 0,
  percent: 0,
  unit: 'percent',
  resetAt: '2026-05-23T02:48:06Z',
  note: '官方配额接口'
}

// 代码适配器自己声明 kind，但不声明 mark（实例绑定层补，见 N 节）
const gemOk = (body = {}) => ok({ kind: 'coding', mark: null, ...body })
const gemErr = (detail) => ({ ...err(detail), kind: 'coding' })
const gemNodata = (detail) => ({ ...nodata(detail), kind: 'coding' })

/** V 段专用的检查器：走 makeRichRequest（富投影，断言得了 method / body） */
async function checkRich(label, { adapter, routes, expect }) {
  const inst = makeRichRequest(routes)
  const snap = await adapter.collect(makeCtx({ request: inst.request }))
  eq(project(snap), expect.snap, label)
  if (expect.call) eq(inst.list, [expect.call], `${label} · 请求`)
  if (expect.calls) eq(inst.list, expect.calls, `${label} · 请求序列`)
  return { snap, list: inst.list }
}

/**
 * V 段的布尔断言。本文件已有的 `ok` 是快照构造器（`ok(body)`），不是断言 ——
 * 直接拿它当断言会静默构造一个快照对象然后丢掉（不断言、不计数、不打印）。
 * 所以这里另起 `vok`（与 test-seam.mjs 的 ok 同形）。
 */
function vok(cond, label) {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}`)
  }
}

// 凭据注入：GEMINI_CLI_HOME 指向临时目录（与 CLAUDE_CONFIG_DIR / CODEX_HOME 同一惯例）。
// HOME 一并指向临时目录，否则 ~/.config/gcloud 的 ADC 真文件会污染「无凭据」断言。
// V 段是文件最后一段，改 env 不影响任何既有段；段末恢复原值。
const GEMINI_TMP = mkdtempSync(joinPath(tmpdir(), 'bd-gemini-'))
const GEMINI_EMPTY = mkdtempSync(joinPath(tmpdir(), 'bd-gemini-empty-'))
writeFileSync(joinPath(GEMINI_TMP, 'oauth_creds.json'), JSON.stringify(GEMINI_FAKE_CREDS))
const savedGeminiHome = process.env.GEMINI_CLI_HOME
const savedHome = process.env.HOME
const savedGac = process.env.GOOGLE_APPLICATION_CREDENTIALS
process.env.GEMINI_CLI_HOME = GEMINI_TMP
process.env.HOME = GEMINI_TMP
delete process.env.GOOGLE_APPLICATION_CREDENTIALS

eq(geminiHome(), GEMINI_TMP, 'V0 GEMINI_CLI_HOME 被识别（与 CLAUDE_CONFIG_DIR / CODEX_HOME 同一惯例）')

const v1 = await checkRich('V1 happy path：单桶 100% → percent 0', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, body: GEMINI_LOAD_OK }, { url: GEMINI_QUOTA, body: { buckets: [GEMINI_BUCKET_FULL] } }],
  expect: {
    snap: gemOk({ source: '官方接口', plan: 'Standard', windows: [V_WIN_FULL] }),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})
eq(v1.snap.dataQuality, 'official', 'V1b 成功时 dataQuality === official')
vok(v1.snap.degradedReason === undefined, 'V1c 适配器不写 degradedReason（那是 applyCachePolicy 的活）')
vok(v1.snap.windows.every((w) => !('limit' in w)), 'V1d 不硬造 limit（窗口只有 percent）')
eq(
  v1.list.map((c) => c.url),
  [GEMINI_LOAD, GEMINI_QUOTA],
  'V1e access_token 有效时不发刷新请求（序列恰好两步）'
)
vok(!v1.list[0].auth.startsWith('token '), 'V1f 业务请求是 Bearer 前缀，不带 copilot 式的 token 前缀')

await checkRich('V2 remainingFraction 0.965 → percent 3.5（一位小数）', {
  adapter: geminiAdapter,
  routes: [
    { url: GEMINI_LOAD, body: GEMINI_LOAD_OK },
    { url: GEMINI_QUOTA, body: { buckets: [gBucket('gemini-3.1-pro-preview', 0.965, '2026-05-23T02:48:06Z')] } }
  ],
  expect: {
    snap: gemOk({
      source: '官方接口',
      plan: 'Standard',
      windows: [
        {
          name: 'gemini-3.1-pro-preview',
          used: 3.5,
          percent: 3.5,
          unit: 'percent',
          resetAt: '2026-05-23T02:48:06Z',
          note: '官方配额接口'
        }
      ]
    }),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})

const v3 = await checkRich('V3 多桶各成一个窗口，非 REQUESTS 桶被过滤', {
  adapter: geminiAdapter,
  routes: [
    { url: GEMINI_LOAD, body: GEMINI_LOAD_OK },
    {
      url: GEMINI_QUOTA,
      body: {
        buckets: [
          gBucket('gemini-3.1-pro-preview', 0.5, '2026-05-23T02:48:06Z'),
          { resetTime: '2026-05-23T02:48:06Z', tokenType: 'INPUT_TOKENS', modelId: 'gemini-3.1-pro-preview', remainingFraction: 0.1 },
          gBucket('gemini-3.1-flash-preview', 0.8, '2026-05-23T02:48:06Z')
        ]
      }
    }
  ],
  expect: {
    snap: gemOk({
      source: '官方接口',
      plan: 'Standard',
      windows: [
        { name: 'gemini-3.1-pro-preview', used: 50, percent: 50, unit: 'percent', resetAt: '2026-05-23T02:48:06Z', note: '官方配额接口' },
        { name: 'gemini-3.1-flash-preview', used: 20, percent: 20, unit: 'percent', resetAt: '2026-05-23T02:48:06Z', note: '官方配额接口' }
      ]
    }),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})
eq(
  v3.snap.windows.map((w) => w.name),
  ['gemini-3.1-pro-preview', 'gemini-3.1-flash-preview'],
  'V3b 每桶一个窗口，name === modelId'
)

await checkRich('V4 数组键是 quota（而非 buckets）时也能解析（宽容回落）', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, body: GEMINI_LOAD_OK }, { url: GEMINI_QUOTA, body: { quota: [GEMINI_BUCKET_FULL] } }],
  expect: {
    snap: gemOk({ source: '官方接口', plan: 'Standard', windows: [V_WIN_FULL] }),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})

const v5 = await checkRich('V5 remainingFraction 缺失的桶被跳过，不产生 NaN', {
  adapter: geminiAdapter,
  routes: [
    { url: GEMINI_LOAD, body: GEMINI_LOAD_OK },
    {
      url: GEMINI_QUOTA,
      body: { buckets: [{ resetTime: '2026-05-23T02:48:06Z', tokenType: 'REQUESTS', modelId: 'ghost-model' }, GEMINI_BUCKET_FULL] }
    }
  ],
  expect: {
    snap: gemOk({ source: '官方接口', plan: 'Standard', windows: [V_WIN_FULL] }),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})
vok(
  v5.snap.windows.every((w) => Number.isFinite(w.percent)),
  'V5b 没有 NaN percent'
)

const v6 = await checkRich('V6 resetTime 缺失时 resetAt 字段整个不存在（不是 null）', {
  adapter: geminiAdapter,
  routes: [
    { url: GEMINI_LOAD, body: GEMINI_LOAD_OK },
    { url: GEMINI_QUOTA, body: { buckets: [{ tokenType: 'REQUESTS', modelId: 'gemini-3.1-pro-preview', remainingFraction: 0.5 }] } }
  ],
  expect: {
    snap: gemOk({
      source: '官方接口',
      plan: 'Standard',
      windows: [{ name: 'gemini-3.1-pro-preview', used: 50, percent: 50, unit: 'percent', note: '官方配额接口' }]
    }),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})
vok(!('resetAt' in v6.snap.windows[0]), 'V6b resetAt 键整个不存在（stable 会吞 undefined，所以直接查键）')

await checkRich('V7 空 buckets → errSnap（不是 ok + 空窗口）', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, body: GEMINI_LOAD_OK }, { url: GEMINI_QUOTA, body: { buckets: [] } }],
  expect: {
    snap: gemErr('官方接口未返回可用的 REQUESTS 配额桶（当前无可查额度）'),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})

const V8_BODY = { somethingElse: 1 }
await checkRich('V8 响应格式未识别：附带 160 字符预览', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, body: GEMINI_LOAD_OK }, { url: GEMINI_QUOTA, body: V8_BODY }],
  expect: {
    snap: gemErr(`响应格式未识别：${JSON.stringify(V8_BODY).slice(0, 160)}`),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})

// V9：凭据 4 条路径全未命中 → noDataSnap（GEMINI_CLI_HOME 与 HOME 都指向空目录）
process.env.GEMINI_CLI_HOME = GEMINI_EMPTY
process.env.HOME = GEMINI_EMPTY
const v9 = await checkRich('V9 未配置：noDataSnap 且点名 gemini 登录入口', {
  adapter: geminiAdapter,
  routes: [],
  expect: {
    snap: gemNodata('未找到 Gemini 凭据（先运行 gemini 登录，或配置 gcloud ADC）'),
    calls: []
  }
})
eq(v9.snap.dataQuality, undefined, 'V9b 失败路径 dataQuality 必须是 undefined（ADR-0002）')
process.env.GEMINI_CLI_HOME = GEMINI_TMP
process.env.HOME = GEMINI_TMP

// V9c：$GOOGLE_APPLICATION_CREDENTIALS 次选路径 + 路径顺序（前者优先）
const GAC_FILE = joinPath(GEMINI_TMP, 'adc.json')
writeFileSync(GAC_FILE, JSON.stringify({ ...GEMINI_FAKE_CREDS, access_token: 'ya29.gac-should-lose' }))
process.env.GOOGLE_APPLICATION_CREDENTIALS = GAC_FILE
const v9c = await checkRich('V9c 两条路径都有凭据时 $GEMINI_CLI_HOME 优先', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, body: GEMINI_LOAD_OK }, { url: GEMINI_QUOTA, body: { buckets: [GEMINI_BUCKET_FULL] } }],
  expect: {
    snap: gemOk({ source: '官方接口', plan: 'Standard', windows: [V_WIN_FULL] }),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})
eq(v9c.list[0].auth, GEMINI_AUTH, 'V9c2 赢的是 GEMINI_CLI_HOME 那份凭据')
process.env.GEMINI_CLI_HOME = GEMINI_EMPTY
await checkRich('V9d 主路径缺失时 $GOOGLE_APPLICATION_CREDENTIALS 兜底', {
  adapter: geminiAdapter,
  routes: [
    { url: GEMINI_LOAD, body: GEMINI_LOAD_OK },
    { url: GEMINI_QUOTA, body: { buckets: [GEMINI_BUCKET_FULL] } }
  ],
  expect: {
    snap: gemOk({ source: '官方接口', plan: 'Standard', windows: [V_WIN_FULL] }),
    calls: [
      { ...V_LOAD_CALL, auth: 'Bearer ya29.gac-should-lose' },
      { ...V_QUOTA_CALL, auth: 'Bearer ya29.gac-should-lose' }
    ]
  }
})
process.env.GEMINI_CLI_HOME = GEMINI_TMP
delete process.env.GOOGLE_APPLICATION_CREDENTIALS

// V10：access_token 过期 → 先 form-encoded 刷新，再走正常两步
writeFileSync(
  joinPath(GEMINI_TMP, 'oauth_creds.json'),
  JSON.stringify({ ...GEMINI_FAKE_CREDS, access_token: 'ya29.expired', expiry_date: Date.now() - 3600_000 })
)
const V_TOKEN_BODY =
  `grant_type=refresh_token&refresh_token=${encodeURIComponent(GEMINI_FAKE_RT)}` +
  `&client_id=${encodeURIComponent('fake-client-id-for-tests')}` +
  `&client_secret=${encodeURIComponent('fake-client-secret-for-tests')}`
const V_TOKEN_CALL = {
  url: GEMINI_TOKEN,
  auth: null,
  accept: 'application/json',
  method: 'POST',
  contentType: 'application/x-www-form-urlencoded',
  body: V_TOKEN_BODY
}
const V_LOAD_CALL_R = { ...V_LOAD_CALL, auth: `Bearer ${GEMINI_REFRESHED_AT}` }
const V_QUOTA_CALL_R = { ...V_QUOTA_CALL, auth: `Bearer ${GEMINI_REFRESHED_AT}` }
await checkRich('V10 access_token 过期时先刷新（form-encoded）再取配额', {
  adapter: geminiAdapter,
  routes: [
    { url: GEMINI_TOKEN, body: { access_token: GEMINI_REFRESHED_AT, expires_in: 3599, token_type: 'Bearer' } },
    { url: GEMINI_LOAD, body: GEMINI_LOAD_OK },
    { url: GEMINI_QUOTA, body: { buckets: [GEMINI_BUCKET_FULL] } }
  ],
  expect: {
    snap: gemOk({ source: '官方接口', plan: 'Standard', windows: [V_WIN_FULL] }),
    calls: [V_TOKEN_CALL, V_LOAD_CALL_R, V_QUOTA_CALL_R]
  }
})

await checkRich('V11 token 端点 400 + invalid_grant → refresh token 被吊销（不是 401）', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_TOKEN, status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } }],
  expect: {
    snap: gemErr('Gemini 凭据已失效（refresh token 被吊销）：请重新运行 gemini 登录'),
    call: V_TOKEN_CALL
  }
})
// 恢复有效凭据文件（后面各条不再走刷新分支）
writeFileSync(joinPath(GEMINI_TMP, 'oauth_creds.json'), JSON.stringify(GEMINI_FAKE_CREDS))

const v12 = await checkRich('V12 loadCodeAssist 401 → 重新登录', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, status: 401, body: { error: 'unauthorized' } }],
  expect: {
    snap: gemErr('凭据失效（HTTP 401）：请重新运行 gemini 登录'),
    call: V_LOAD_CALL
  }
})
vok(v12.snap.degradedReason === undefined, 'V12b 错误路径也不写 degradedReason')

await checkRich('V13 retrieveUserQuota 403 → 重新登录', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, body: GEMINI_LOAD_OK }, { url: GEMINI_QUOTA, status: 403, body: {} }],
  expect: {
    snap: gemErr('凭据失效（HTTP 403）：请重新运行 gemini 登录'),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})

await checkRich('V14 403 + SECURITY_POLICY_VIOLATED → 点名 VPC 服务边界', {
  adapter: geminiAdapter,
  routes: [
    {
      url: GEMINI_LOAD,
      status: 403,
      body: { error: { code: 403, message: 'Request is prohibited by organization policy', details: [{ reason: 'SECURITY_POLICY_VIOLATED' }] } }
    }
  ],
  expect: {
    snap: gemErr('请求被 VPC 服务边界拦截（SECURITY_POLICY_VIOLATED）：请联系管理员放行，或切换网络后重试'),
    call: V_LOAD_CALL
  }
})

await checkRich('V15 403 + cloudshell-gca → 给 gcloud config 指引', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, status: 403, body: { cloudaicompanionProject: 'cloudshell-gca' } }],
  expect: {
    snap: gemErr('默认 Cloud Shell 项目无 Code Assist 许可（cloudshell-gca）：请执行 gcloud config set project <你的项目ID> 后重试'),
    call: V_LOAD_CALL
  }
})

await checkRich('V16 loadCodeAssist 200 但配额归属项目缺失 → 未绑定许可', {
  adapter: geminiAdapter,
  routes: [
    {
      url: GEMINI_LOAD,
      body: { currentTier: { id: 'standard-tier', name: 'Standard' }, cloudaicompanionProject: null }
    }
  ],
  expect: {
    snap: gemErr('服务端未返回配额归属项目（该账号未绑定 Code Assist Standard / Enterprise 许可）'),
    call: V_LOAD_CALL
  }
})

const v17 = await checkRich('V17 免费档退役（currentTier）：errSnap + 2026-06-18 文案', {
  adapter: geminiAdapter,
  routes: [
    {
      url: GEMINI_LOAD,
      body: { currentTier: { id: 'free-tier', name: 'Free' }, cloudaicompanionProject: GEMINI_PROJECT }
    }
  ],
  expect: {
    snap: gemErr(
      'Google 已于 2026-06-18 关停 Code Assist 个人免费档 / AI Pro / Ultra（Login with Google 已移除），本账号无可查额度：如需继续使用请绑定 Workspace Code Assist Standard / Enterprise 许可'
    ),
    call: V_LOAD_CALL
  }
})
vok(v17.snap.detail.includes('2026-06-18'), 'V17b 退役文案含 2026-06-18（终态，不是含糊的「无数据」）')

const v18 = await checkRich('V18 免费档退役（ineligibleTiers）：回显 Google 原文', {
  adapter: geminiAdapter,
  routes: [
    {
      url: GEMINI_LOAD,
      body: {
        currentTier: { id: 'standard-tier', name: 'Standard' },
        ineligibleTiers: [{ tierId: 'free-tier', reasonMessage: 'Google AI Pro is no longer supported' }],
        cloudaicompanionProject: GEMINI_PROJECT
      }
    }
  ],
  expect: {
    snap: gemErr(
      'Google 已于 2026-06-18 关停 Code Assist 个人免费档 / AI Pro / Ultra（Login with Google 已移除），本账号无可查额度（Google AI Pro is no longer supported）：如需继续使用请绑定 Workspace Code Assist Standard / Enterprise 许可'
    ),
    call: V_LOAD_CALL
  }
})
vok(v18.snap.detail.includes('2026-06-18'), 'V18b 退役文案含 2026-06-18')

await checkRich('V19 paidTier 存在时 plan 取 paidTier.name', {
  adapter: geminiAdapter,
  routes: [
    {
      url: GEMINI_LOAD,
      body: {
        currentTier: { id: 'standard-tier', name: 'Standard' },
        paidTier: { id: 'enterprise-tier', name: 'Enterprise' },
        cloudaicompanionProject: GEMINI_PROJECT
      }
    },
    { url: GEMINI_QUOTA, body: { buckets: [GEMINI_BUCKET_FULL] } }
  ],
  expect: {
    snap: gemOk({ source: '官方接口', plan: 'Enterprise', windows: [V_WIN_FULL] }),
    calls: [V_LOAD_CALL, V_QUOTA_CALL]
  }
})

await checkRich('V20 loadCodeAssist HTTP 500', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, status: 500, body: {} }],
  expect: { snap: gemErr('HTTP 500'), call: V_LOAD_CALL }
})

await checkRich('V21 网络类错误：包成「请求失败:」', {
  adapter: geminiAdapter,
  routes: [{ url: GEMINI_LOAD, throw: 'fetch failed' }],
  expect: { snap: gemErr('请求失败: fetch failed'), call: V_LOAD_CALL }
})

// ── 注册与目录（AC1–AC4 的静态侧）──
const { CODE_ADAPTERS: V_CODE_ADAPTERS } = await loadTs('src/main/adapters/index.ts')
// ⚠ loadTs 每次重新求值模块：这里拿到的 CODE_ADAPTERS.gemini 与 V 段直载的
// geminiAdapter 是两个求值产物，判引用相等恒假 —— 只能判注册字段。
vok(V_CODE_ADAPTERS.gemini?.id === 'gemini', 'V22 前置：CODE_ADAPTERS 里找得到 gemini')
eq(
  { id: V_CODE_ADAPTERS.gemini?.id, kind: V_CODE_ADAPTERS.gemini?.kind, builtin: V_CODE_ADAPTERS.gemini?.builtin },
  { id: 'gemini', kind: 'coding', builtin: true },
  'V22 CODE_ADAPTERS 注册了 gemini（与适配器自声明的身份一致）'
)
eq(
  (({ id, name, kind, protocol, localCredential, singleton }) => ({ id, name, kind, protocol, localCredential, singleton }))(
    providers.presetById('gemini')
  ),
  { id: 'gemini', name: 'Gemini Code Assist', kind: 'coding', protocol: 'gemini', localCredential: true, singleton: true },
  'V23 BUILTIN_PRESETS 有 gemini 条目（coding + 本机凭据 + 单例）'
)
vok(!('keyHint' in providers.presetById('gemini')), 'V23b gemini 预设无 keyHint（本机文件型三家一致）')
eq(geminiAdapter.kind, 'coding', 'V24 kind === coding（订阅制 + 限额 + 重置时间）')
eq(geminiAdapter.id, 'gemini', 'V24b preset id == protocol id == mark == gemini（自定义实例才拿得到 logo）')

// ── 静态守卫（每条先有前置，否则负向断言会空洞通过）──
const geminiSrc = readFileSync(new URL('../src/main/adapters/gemini.ts', import.meta.url), 'utf8')
const geminiCode = geminiSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
vok(geminiCode.length > 0, 'VSG0 前置：读得到 gemini.ts 去注释源码')
vok(
  /loadCodeAssist/.test(geminiCode) && /retrieveUserQuota/.test(geminiCode) && /oauth2\.googleapis\.com\/token/.test(geminiCode),
  'VSG1 前置：三个端点常量都在源码里（下面的守卫不能空洞通过）'
)
vok(
  (geminiCode.match(/method:\s*'POST'/g) ?? []).length >= 3,
  'VSG2 三个端点都走 method POST（改回 GET 即红）'
)
vok(
  /JSON\.stringify\(\{\s*project\s*\}\)/.test(geminiCode),
  'VSG3 retrieveUserQuota 的 body 恰好是 { project }（删掉即红）'
)
vok(!/keychain|setKey/.test(geminiCode), 'VSG4 未 import keychain / setKey（不回写凭据）')
vok(
  /application\/x-www-form-urlencoded/.test(geminiCode),
  'VSG5 token 刷新是 form-encoded（不是 JSON）'
)
vok(/Authorization:\s*`Bearer /.test(geminiCode), 'VSG6 业务请求用 Bearer 前缀（不带 copilot 式的 token 前缀）')

// 恢复环境（V 段改过的全部 env 还原；临时目录删掉）
if (savedGeminiHome === undefined) delete process.env.GEMINI_CLI_HOME
else process.env.GEMINI_CLI_HOME = savedGeminiHome
if (savedHome === undefined) delete process.env.HOME
else process.env.HOME = savedHome
if (savedGac === undefined) delete process.env.GOOGLE_APPLICATION_CREDENTIALS
else process.env.GOOGLE_APPLICATION_CREDENTIALS = savedGac
rmSync(GEMINI_TMP, { recursive: true, force: true })
rmSync(GEMINI_EMPTY, { recursive: true, force: true })

// ═══════════════════════════════════════════════════════════════════════════════
// W. Cursor（代码适配器）
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nW. Cursor（代码适配器）')

// ── W 段夹具 ─────────────────────────────────────────────────────────────────
// 来源（第三方记录 + 官方论坛，本机无账号可抓 —— 逐字标注，不得标「实测」）：
// · 字段形状（planUsage.includedSpend/remaining/limit（分）、billingCycleStart/End
//   （unix 毫秒字符串）、spendLimitUsage.individualLimit/Used、limitType）取自
//   cbnsndwch/pacebar docs/providers/cursor（MIT，检索 2026-10-01）
// · 数值样本（includedSpend 23222 / remaining 16778 / limit 40000；
//   1288 / 712 / 2000 + displayMessage 原文）取自 Cursor 官方论坛 2026-08-12
//   用户贴文（检索 2026-10-01）。两个独立来源互证不变量 includedSpend+remaining===limit。
// ⚠ 凭据字面量红线（keystore.ts:6）：JWT 全用 {"alg":"none"} + base64url 自造，明显假。

const { cursorAdapter, cursorStateDb, cursorAuthJsonCandidates } = await loadTs('src/main/adapters/cursor.ts')

const CURSOR_URL = 'https://api2.cursor.sh/aiserver.v1.DashboardService/GetCurrentPeriodUsage'
const b64u = (s) => Buffer.from(s, 'utf-8').toString('base64url')
const CURSOR_JWT = `${b64u('{"alg":"none"}')}.${b64u('{"sub":"user_testcursor","exp":2000000000}')}.fakesig`
const CURSOR_JWT_EXPIRED = `${b64u('{"alg":"none"}')}.${b64u('{"sub":"user_testcursor","exp":1000000000}')}.fakesig`
const CURSOR_JWT_MANUAL = `${b64u('{"alg":"none"}')}.${b64u('{"sub":"user_manualpaste","exp":2000000000}')}.fakesig`

const W_CYCLE_END = '1771077734000'
const W_RESET_AT = new Date(1771077734000).toISOString()
const W_USAGE_BASIC = {
  billingCycleStart: '1768399334000',
  billingCycleEnd: W_CYCLE_END,
  planUsage: {
    includedSpend: 1288,
    bonusSpend: 0,
    remaining: 712,
    limit: 2000,
    remainingBonus: false,
    autoPercentUsed: 0,
    apiPercentUsed: 46.444,
    totalPercentUsed: 15.48
  },
  spendLimitUsage: {
    totalSpend: 0,
    pooledLimit: 0,
    pooledUsed: 0,
    pooledRemaining: 0,
    individualLimit: 0,
    individualUsed: 0,
    individualRemaining: 0,
    limitType: 'user'
  },
  enabled: true,
  displayMessage: "You've used 64% of your included usage"
}
const W_CALL = {
  url: CURSOR_URL,
  auth: `Bearer ${CURSOR_JWT}`,
  accept: null,
  method: 'POST',
  contentType: 'application/json',
  connectVersion: '1',
  body: '{}'
}
const W_WIN_BASIC = {
  name: '本月套餐',
  used: 12.88,
  limit: 20,
  unit: 'usd',
  percent: 64.4,
  resetAt: W_RESET_AT,
  note: '官方接口'
}

// 代码适配器自己声明 kind，但不声明 mark（实例绑定层补，见 N 节）
const curOk = (body = {}) => ok({ kind: 'coding', mark: null, ...body })
const curErr = (detail) => ({ ...err(detail), kind: 'coding' })
const curNodata = (detail) => ({ ...nodata(detail), kind: 'coding' })

/**
 * callProjectRich 的 W 段扩展：多记 `Connect-Protocol-Version`。
 *
 * 为什么另起函数而不是给 callProjectRich 加字段：它是 V 段（Gemini）与 W 段
 * 共享的投影，`inst.list` 元素被全等比较 —— 加键会让 V 段每条请求断言变红
 * （spec/adapters/index.md「给共享夹具加函数而不是改函数」）。
 */
function callProjectCursor(req) {
  const headers = req.headers ?? {}
  const k = Object.keys(headers).find((x) => x.toLowerCase() === 'connect-protocol-version')
  return { ...callProjectRich(req), connectVersion: k ? headers[k] : null }
}

/** 与 makeRichRequest 行为完全相同（同 URL 精确匹配、未覆盖即抛），只是 list 记的是 W 投影 */
function makeCursorRequest(routes) {
  const list = []
  return {
    list,
    request: async (req) => {
      list.push(callProjectCursor(req))
      const r = routes.find((x) => x.url === req.url)
      if (!r) throw new TypeError(`fetch failed（本套件未覆盖的 URL: ${req.url}）`)
      if (r.throw) throw new TypeError(r.throw)
      return { status: r.status ?? 200, text: typeof r.body === 'string' ? r.body : JSON.stringify(r.body) }
    }
  }
}

/** W 段专用的检查器：走 makeCursorRequest（富投影 + Connect 头，断言得了 method / body / 三个头）+ 凭据与 setKey 探针 */
async function checkCursor(label, { adapter, routes, expect, key = null }) {
  const inst = makeCursorRequest(routes)
  const keyIds = []
  const setKeys = []
  const snap = await adapter.collect(
    makeCtx({ key, request: inst.request, onKey: (id) => keyIds.push(id), onSetKey: (id, v) => setKeys.push([id, v]) })
  )
  eq(project(snap), expect.snap, label)
  if (expect.call) eq(inst.list, [expect.call], `${label} · 请求`)
  if (expect.calls) eq(inst.list, expect.calls, `${label} · 请求序列`)
  if (expect.keyIds) eq(keyIds, expect.keyIds, `${label} · 凭据查询 id`)
  return { snap, list: inst.list, keyIds, setKeys }
}

// 凭据隔离：HOME 与 XDG_CONFIG_HOME 都指向空目录，否则真机的
// ~/.cursor/auth.json 会污染「三源全空」断言（与 V 段同一手法）。
// W 段是文件最后一段，改 env 不影响任何既有段；段末恢复原值。
const CURSOR_TMP = mkdtempSync(joinPath(tmpdir(), 'bd-cursor-'))
const CURSOR_EMPTY = mkdtempSync(joinPath(tmpdir(), 'bd-cursor-empty-'))
const savedCursorDb = process.env.CURSOR_STATE_DB
const savedCursorCfg = process.env.CURSOR_CONFIG_DIR
const savedXdgCursor = process.env.XDG_CONFIG_HOME
const savedHomeCursor = process.env.HOME
const savedAppDataCursor = process.env.APPDATA
process.env.HOME = CURSOR_EMPTY
process.env.XDG_CONFIG_HOME = CURSOR_EMPTY
delete process.env.CURSOR_CONFIG_DIR
if (process.platform === 'win32') process.env.APPDATA = CURSOR_EMPTY

// 主夹具库：token 用 JSON 再包一层（VS Code 全局存储形态），套餐名用裸串（两种解码分支都走到）
const { DatabaseSync: CursorDb } = await import('node:sqlite')
function makeCursorDb(file, entries) {
  const db = new CursorDb(file)
  db.prepare('CREATE TABLE ItemTable(key TEXT PRIMARY KEY, value TEXT)').run()
  const ins = db.prepare('INSERT INTO ItemTable(key, value) VALUES (?, ?)')
  for (const [k, v] of entries) ins.run(k, v)
  db.close()
}
const CURSOR_DB = joinPath(CURSOR_TMP, 'state.vscdb')
makeCursorDb(CURSOR_DB, [
  ['cursorAuth/accessToken', JSON.stringify(CURSOR_JWT)],
  ['cursorAuth/stripeMembershipType', 'pro']
])
process.env.CURSOR_STATE_DB = CURSOR_DB

eq(cursorStateDb(), CURSOR_DB, 'W0 CURSOR_STATE_DB 被识别（凭据探测可注入）')
delete process.env.CURSOR_STATE_DB
vok(cursorStateDb().endsWith('state.vscdb'), 'W0b 默认路径落在 state.vscdb（各平台同名）')
process.env.CURSOR_STATE_DB = CURSOR_DB
vok(
  cursorAuthJsonCandidates().some((p) => p.endsWith(joinPath('.cursor', 'auth.json'))),
  'W0c 候选含 ~/.cursor/auth.json（多候选试探）'
)

const w1 = await checkCursor('W1 happy path：1288/712/2000 → used 12.88 + 自算 64.4%', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: W_USAGE_BASIC }],
  expect: {
    snap: curOk({ source: '官方接口', plan: 'Pro', windows: [W_WIN_BASIC], detail: '本机配置自动读取（state.vscdb）' }),
    call: W_CALL
  }
})
eq(w1.snap.dataQuality, 'official', 'W1b 成功时 dataQuality === official')
vok(w1.snap.degradedReason === undefined, 'W1c 适配器不写 degradedReason（那是 applyCachePolicy 的活）')
vok(!JSON.stringify(w1.snap).includes('PercentUsed'), 'W1d 快照里无服务端 percent 任一键（total/auto/api）')

await checkCursor('W2 论坛样本：23222/16778/40000 → used 232.22 + 自算 58.1%', {
  adapter: cursorAdapter,
  routes: [
    {
      url: CURSOR_URL,
      body: { ...W_USAGE_BASIC, planUsage: { includedSpend: 23222, remaining: 16778, limit: 40000 } }
    }
  ],
  expect: {
    snap: curOk({
      source: '官方接口',
      plan: 'Pro',
      windows: [{ name: '本月套餐', used: 232.22, limit: 400, unit: 'usd', percent: 58.1, resetAt: W_RESET_AT, note: '官方接口' }],
      detail: '本机配置自动读取（state.vscdb）'
    }),
    call: W_CALL
  }
})

await checkCursor('W3 individualLimit > 0 时加「按需预算」第二窗口', {
  adapter: cursorAdapter,
  routes: [
    {
      url: CURSOR_URL,
      body: {
        ...W_USAGE_BASIC,
        spendLimitUsage: { individualLimit: 10000, individualUsed: 2500, individualRemaining: 7500, limitType: 'user' }
      }
    }
  ],
  expect: {
    snap: curOk({
      source: '官方接口',
      plan: 'Pro',
      windows: [W_WIN_BASIC, { name: '按需预算', used: 25, limit: 100, unit: 'usd', percent: 25, note: '官方接口' }],
      detail: '本机配置自动读取（state.vscdb）'
    }),
    call: W_CALL
  }
})

await checkCursor('W3b limitType team 时按需预算用 pooled 口径', {
  adapter: cursorAdapter,
  routes: [
    {
      url: CURSOR_URL,
      body: {
        ...W_USAGE_BASIC,
        spendLimitUsage: { pooledLimit: 50000, pooledUsed: 10000, pooledRemaining: 40000, limitType: 'team' }
      }
    }
  ],
  expect: {
    snap: curOk({
      source: '官方接口',
      plan: 'Pro',
      windows: [W_WIN_BASIC, { name: '按需预算', used: 100, limit: 500, unit: 'usd', percent: 20, note: '官方接口' }],
      detail: '本机配置自动读取（state.vscdb）'
    }),
    call: W_CALL
  }
})

const w4 = await checkCursor('W4 不变量不成立 → errSnap（绝不返回 0）', {
  adapter: cursorAdapter,
  routes: [
    { url: CURSOR_URL, body: { ...W_USAGE_BASIC, planUsage: { includedSpend: 100, remaining: 100, limit: 40000 } } }
  ],
  expect: {
    snap: curErr('响应格式未识别：includedSpend(100) + remaining(100) ≠ limit(40000)'),
    call: W_CALL
  }
})

const w5 = await checkCursor('W5 无 planUsage（团队形状）→ errSnap，不从人话正则数字', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: { billingCycleStart: '1768399334000', billingCycleEnd: W_CYCLE_END, teamUsage: {} } }],
  expect: {
    snap: curErr(`响应格式未识别：缺少 planUsage（团队/企业账号口径暂不支持）：${JSON.stringify({ billingCycleStart: '1768399334000', billingCycleEnd: W_CYCLE_END, teamUsage: {} }).slice(0, 160)}`),
    call: W_CALL
  }
})

const w6 = await checkCursor('W6 isUnlimited → 无 limit 窗口 + 不限量', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: { isUnlimited: true, billingCycleEnd: W_CYCLE_END } }],
  expect: {
    snap: curOk({
      source: '官方接口',
      plan: 'Pro',
      windows: [{ name: '本月套餐', used: 0, unit: 'usd', note: '当前套餐不限量' }],
      detail: '本机配置自动读取（state.vscdb）'
    }),
    call: W_CALL
  }
})
vok(!('percent' in w6.snap.windows[0]) && !('limit' in w6.snap.windows[0]), 'W6b 无 limit 无 percent 键（不给假进度条）')
eq(w6.snap.dataQuality, 'official', 'W6c 不限量路径 dataQuality 仍是 official')

const w401 = await checkCursor('W7 401 → 重新登录文案', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, status: 401, body: { code: 'unauthenticated' } }],
  expect: {
    snap: curErr('Cursor 会话已失效（HTTP 401）：请在 Cursor 中重新登录后重试'),
    call: W_CALL
  }
})
eq(w401.snap.dataQuality, undefined, 'W7b 失败路径 dataQuality 必须是 undefined（ADR-0002）')

const w429 = await checkCursor('W7c 429 → 限流文案', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, status: 429, body: {} }],
  expect: {
    snap: curErr('Cursor 接口限流（HTTP 429）：稍后将自动重试'),
    call: W_CALL
  }
})
vok(!String(w429.snap.detail).includes('检查网络'), 'W7c2 限流文案不含「检查网络」')

await checkCursor('W7d 其它非 200 → HTTP <status>', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, status: 500, body: {} }],
  expect: { snap: curErr('HTTP 500'), call: W_CALL }
})

await checkCursor('W7e 网络类错误 → 包成「请求失败:」', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, throw: 'fetch failed' }],
  expect: { snap: curErr('请求失败: fetch failed'), call: W_CALL }
})

const W8_BODY = { planUsage: { includedSpend: 'lots', remaining: 1, limit: 2 } }
const w8 = await checkCursor('W8 planUsage 非数字 → 响应格式未识别 + 160 字符预览', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: W8_BODY }],
  expect: {
    snap: curErr(`响应格式未识别：${JSON.stringify(W8_BODY).slice(0, 160)}`),
    call: W_CALL
  }
})

// W9：三源全空 → noDataSnap（CURSOR_STATE_DB 指向不存在的文件，getKey 给 null）
process.env.CURSOR_STATE_DB = joinPath(CURSOR_EMPTY, 'state.vscdb')
const w9 = await checkCursor('W9 未配置：noDataSnap 且点名登录入口与两个文件路径', {
  adapter: cursorAdapter,
  routes: [],
  key: null,
  expect: {
    snap: curNodata(`未找到 Cursor 凭据（请先在 Cursor 中登录；已查找 ${joinPath(CURSOR_EMPTY, 'state.vscdb')} 与 auth.json）`),
    calls: [],
    keyIds: ['cursor']
  }
})
eq(w9.snap.dataQuality, undefined, 'W9b 失败路径 dataQuality 必须是 undefined（ADR-0002）')
vok(
  String(w9.snap.detail).includes('Cursor') &&
    String(w9.snap.detail).includes('state.vscdb') &&
    String(w9.snap.detail).includes('auth.json'),
  'W9c 文案点名登录入口与两个文件路径'
)
process.env.CURSOR_STATE_DB = CURSOR_DB

// W10：JWT exp 已过 → error 且请求序列为空（本地判定，不出网）
const CURSOR_DB_EXPIRED = joinPath(CURSOR_TMP, 'expired.vscdb')
makeCursorDb(CURSOR_DB_EXPIRED, [['cursorAuth/accessToken', CURSOR_JWT_EXPIRED]])
process.env.CURSOR_STATE_DB = CURSOR_DB_EXPIRED
const w10 = await checkCursor('W10 JWT exp 已过 → error（在 Cursor 中重新登录）', {
  adapter: cursorAdapter,
  routes: [],
  key: null,
  expect: {
    snap: curErr('Cursor 登录已过期：请在 Cursor 中重新登录后重试'),
    calls: []
  }
})
eq(w10.list.length, 0, 'W10b 请求序列为空（本地判定，不发请求）')
eq(w10.snap.dataQuality, undefined, 'W10c 失败路径 dataQuality 必须是 undefined')
process.env.CURSOR_STATE_DB = CURSOR_DB

const w11 = await checkCursor('W11 手动粘贴优先级最低：本机文件有值时用文件的', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: W_USAGE_BASIC }],
  key: CURSOR_JWT_MANUAL,
  expect: {
    snap: curOk({ source: '官方接口', plan: 'Pro', windows: [W_WIN_BASIC], detail: '本机配置自动读取（state.vscdb）' }),
    call: W_CALL
  }
})
eq(w11.list[0].auth, `Bearer ${CURSOR_JWT}`, 'W11b 赢的是 state.vscdb 那份凭据（不是手动粘贴的）')

// W11b：本机文件全空时手动粘贴兜底（plan 无同库可读，保持缺省）
process.env.CURSOR_STATE_DB = joinPath(CURSOR_EMPTY, 'state.vscdb')
await checkCursor('W11c 本机文件全空时手动粘贴兜底', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: W_USAGE_BASIC }],
  key: CURSOR_JWT_MANUAL,
  expect: {
    snap: curOk({ source: '官方接口', windows: [W_WIN_BASIC], detail: '手动配置的凭据' }),
    call: { ...W_CALL, auth: `Bearer ${CURSOR_JWT_MANUAL}` }
  }
})
process.env.CURSOR_STATE_DB = CURSOR_DB

const w12 = await checkCursor('W12 成功路径不调 setKey（锁住「不自愈」决策）', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: W_USAGE_BASIC }],
  key: null,
  expect: {
    snap: curOk({ source: '官方接口', plan: 'Pro', windows: [W_WIN_BASIC], detail: '本机配置自动读取（state.vscdb）' }),
    call: W_CALL
  }
})
eq(w12.setKeys.length, 0, 'W12b setKey 零调用')
eq(w401.setKeys.length, 0, 'W12c 错误路径也不调 setKey')

// W13：token 以 UTF-16LE BLOB 落盘（CodexBar 实证形态）→ 识别后可用，不判空
const CURSOR_DB_NUL = joinPath(CURSOR_TMP, 'nul.vscdb')
makeCursorDb(CURSOR_DB_NUL, [
  ['cursorAuth/accessToken', Buffer.from(CURSOR_JWT, 'utf16le')],
  ['cursorAuth/stripeMembershipType', 'ultra']
])
process.env.CURSOR_STATE_DB = CURSOR_DB_NUL
await checkCursor('W13 token 以 UTF-16LE BLOB 落盘 → 识别后可用，不判空', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: W_USAGE_BASIC }],
  expect: {
    snap: curOk({ source: '官方接口', plan: 'Ultra', windows: [W_WIN_BASIC], detail: '本机配置自动读取（state.vscdb）' }),
    call: W_CALL
  }
})
process.env.CURSOR_STATE_DB = CURSOR_DB

// W14：同库无套餐名 → plan 字段省略（不编造）
const CURSOR_DB_NOPLAN = joinPath(CURSOR_TMP, 'noplan.vscdb')
makeCursorDb(CURSOR_DB_NOPLAN, [['cursorAuth/accessToken', JSON.stringify(CURSOR_JWT)]])
process.env.CURSOR_STATE_DB = CURSOR_DB_NOPLAN
const w14 = await checkCursor('W14 套餐名拿不到时 plan 字段省略', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: W_USAGE_BASIC }],
  expect: {
    snap: curOk({ source: '官方接口', windows: [W_WIN_BASIC], detail: '本机配置自动读取（state.vscdb）' }),
    call: W_CALL
  }
})
eq(project(w14.snap).plan, null, 'W14b plan 缺省（拿不到就留空，不编造）')
process.env.CURSOR_STATE_DB = CURSOR_DB

// W15：每条失败路径 dataQuality 都是 undefined，且永不出现 local
for (const [tag, s] of [['W4', w4.snap], ['W5', w5.snap], ['W8', w8.snap], ['W9', w9.snap], ['W10', w10.snap], ['W401', w401.snap], ['W429', w429.snap]]) {
  vok(s.dataQuality === undefined, `W15 ${tag} dataQuality === undefined`)
  vok(s.degradedReason === undefined, `W15b ${tag} 不写 degradedReason`)
  vok(s.dataQuality !== 'local', `W15c ${tag} 永不出现 local`)
}

// W16：vscdb 打不开（非 DB 文件 → 真实失败路径，不 mock）→ 回落 auth.json
const CURSOR_BAD_DB = joinPath(CURSOR_TMP, 'bad.vscdb')
writeFileSync(CURSOR_BAD_DB, '这不是 SQLite 数据库', 'utf-8')
process.env.CURSOR_STATE_DB = CURSOR_BAD_DB
const CURSOR_CFG = mkdtempSync(joinPath(tmpdir(), 'bd-cursor-cfg-'))
writeFileSync(joinPath(CURSOR_CFG, 'auth.json'), JSON.stringify({ accessToken: CURSOR_JWT }), 'utf-8')
process.env.CURSOR_CONFIG_DIR = CURSOR_CFG
await checkCursor('W16 vscdb 只读失败 → 回落 auth.json（不碰 Cursor 目录）', {
  adapter: cursorAdapter,
  routes: [{ url: CURSOR_URL, body: W_USAGE_BASIC }],
  expect: {
    snap: curOk({ source: '官方接口', windows: [W_WIN_BASIC], detail: '本机配置自动读取（auth.json）' }),
    call: W_CALL
  }
})
delete process.env.CURSOR_CONFIG_DIR
process.env.CURSOR_STATE_DB = CURSOR_DB
rmSync(CURSOR_CFG, { recursive: true, force: true })

// ── 注册与目录（AC1–AC4 的静态侧）──
const { CODE_ADAPTERS: W_CODE_ADAPTERS } = await loadTs('src/main/adapters/index.ts')
// ⚠ loadTs 每次重新求值模块：这里拿到的 CODE_ADAPTERS.cursor 与 W 段直载的
// cursorAdapter 是两个求值产物，判引用相等恒假 —— 只能判注册字段。
vok(W_CODE_ADAPTERS.cursor?.id === 'cursor', 'W17 前置：CODE_ADAPTERS 里找得到 cursor')
eq(
  { id: W_CODE_ADAPTERS.cursor?.id, kind: W_CODE_ADAPTERS.cursor?.kind, builtin: W_CODE_ADAPTERS.cursor?.builtin },
  { id: 'cursor', kind: 'coding', builtin: true },
  'W17 CODE_ADAPTERS 注册了 cursor（与适配器自声明的身份一致）'
)
eq(
  (({ id, name, kind, protocol, localCredential, singleton }) => ({ id, name, kind, protocol, localCredential, singleton }))(
    providers.presetById('cursor')
  ),
  { id: 'cursor', name: 'Cursor', kind: 'coding', protocol: 'cursor', localCredential: true, singleton: true },
  'W17b BUILTIN_PRESETS 有 cursor 条目（coding + 本机凭据 + 单例）'
)
vok(!('keyHint' in providers.presetById('cursor')), 'W17c cursor 预设无 keyHint（本机文件型一致）')
eq(cursorAdapter.kind, 'coding', 'W17d kind === coding（订阅制 + 限额 + 重置日）')
eq(cursorAdapter.id, 'cursor', 'W17e preset id == protocol id == mark == cursor（自定义实例才拿得到 logo）')

// ── 静态守卫（每条先有前置，否则负向断言会空洞通过）──
const cursorSrc = readFileSync(new URL('../src/main/adapters/cursor.ts', import.meta.url), 'utf8')
const cursorCode = cursorSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
vok(cursorCode.length > 0, 'WSG0 前置：读得到 cursor.ts 去注释源码')
vok(/GetCurrentPeriodUsage/.test(cursorCode), 'WSG1 前置：用量端点在源码里（下面的守卫不能空洞通过）')
vok(/method:\s*'POST'/.test(cursorCode), "WSG2 请求是 method POST（改回 GET 即红，W1 的请求断言兜底）")
vok(/included\s*\/\s*limit/.test(cursorCode), 'WSG3 percent 由 includedSpend/limit 自算（改读服务端字段即红，W1/W2 兜底）')
vok(!/totalPercentUsed|autoPercentUsed|apiPercentUsed/.test(cursorCode), 'WSG4 服务端 percent 字段一个都不读（冻结事故的教训）')
vok(!/keychain|setKey/.test(cursorCode), 'WSG5 未 import keychain / setKey（不回写凭据）')
vok(/Authorization:\s*`Bearer /.test(cursorCode), 'WSG6 业务请求用 Bearer 前缀（不带 copilot 式的 token 前缀）')
vok(
  /Connect-Protocol-Version/.test(cursorCode) && /Content-Type/.test(cursorCode),
  'WSG7 三个头显式写全（不依赖接缝自动补，否则测试桩测不到真头）'
)
eq(PROTOCOLS.cursor, undefined, 'WSG8 Cursor 不进 protocols.ts 声明表（N7 额外保险）')

// 恢复环境（W 段改过的全部 env 还原；临时目录删掉）
if (savedCursorDb === undefined) delete process.env.CURSOR_STATE_DB
else process.env.CURSOR_STATE_DB = savedCursorDb
if (savedCursorCfg === undefined) delete process.env.CURSOR_CONFIG_DIR
else process.env.CURSOR_CONFIG_DIR = savedCursorCfg
if (savedXdgCursor === undefined) delete process.env.XDG_CONFIG_HOME
else process.env.XDG_CONFIG_HOME = savedXdgCursor
if (savedHomeCursor === undefined) delete process.env.HOME
else process.env.HOME = savedHomeCursor
if (savedAppDataCursor === undefined) delete process.env.APPDATA
else process.env.APPDATA = savedAppDataCursor
rmSync(CURSOR_TMP, { recursive: true, force: true })
rmSync(CURSOR_EMPTY, { recursive: true, force: true })

// ═══════════════════════════════════════════════════════════════════════════════
// X. Google Antigravity（代码适配器）
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nX. Google Antigravity（代码适配器）')

// ── X 段夹具 ─────────────────────────────────────────────────────────────────
// 来源（二手实录，本机无 Antigravity 可抓 —— 逐字标注，不得标「实测」）：
// · 响应形状（groups[].displayName / buckets[].bucketId/displayName/window/resetTime/
//   remainingFraction；2 池 × 2 窗口）取自 can1357/oh-my-pi#9940 贴出的真实 JSON
//   （检索 2026-10-01）与 quotas crate live fixture（2026-07-14）交叉一致的部分，
//   按手写重造。
// · 三种 nesting（顶层 groups / response.groups / summary.groups）与三种 fraction
//   写法（驼峰 / 蛇形 / case-value）取自 usagebar docs/providers/antigravity.md
//   （MIT fork，检索 2026-10-01）。
// · loadCodeAssist 的 metadata 与 paidTier 陷阱（currentTier 对 Pro 也报 free-tier，
//   真实订阅在 paidTier）取自 pi-antigravity 源码注释（检索 2026-10-01）。
// ⚠ 凭据字面量红线（keystore.ts:6）：token 全用 fake 占位，不得换成真值。

const { antigravityAdapter, antigravityTokenFile, readAntigravityToken, parseQuotaSummary } =
  await loadTs('src/main/adapters/antigravity.ts')

const AG_H1 = 'https://daily-cloudcode-pa.googleapis.com'
const AG_H2 = 'https://daily-cloudcode-pa.sandbox.googleapis.com'
const AG_H3 = 'https://cloudcode-pa.googleapis.com'
const AG_LOAD = `${AG_H1}/v1internal:loadCodeAssist`
const AG_QUOTA = `${AG_H1}/v1internal:retrieveUserQuotaSummary`
const AG_LOAD_BODY = JSON.stringify({
  metadata: { ideType: 'ANTIGRAVITY', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI' }
})
const AG_PROJECT = 'test-cloudaicompanion-project-1' // 形状仿 cloudaicompanionProject
const AG_QUOTA_BODY = JSON.stringify({ project: AG_PROJECT })
const AG_TOKEN = 'ya29.fake-antigravity-token-for-tests'
const AG_TOKEN_KC = 'ya29.fake-antigravity-keychain-for-tests'
const AG_TOKEN_MANUAL = 'ya29.fake-antigravity-manual-for-tests'

/** loadCodeAssist：currentTier 报 free-tier，真实订阅在 paidTier（AC10 的覆盖对象） */
const AG_LOAD_OK = {
  currentTier: { id: 'free-tier', name: 'Free' },
  paidTier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
  cloudaicompanionProject: AG_PROJECT
}

const AG_RESET_WEEK = '2026-08-29T12:08:59.000Z'
const AG_RESET_5H = '2026-08-27T15:45:28.000Z'

/** retrieveUserQuotaSummary：2 组 × 2 窗口（驼峰写法） */
const AG_QUOTA_OK = {
  groups: [
    {
      displayName: 'Gemini Models',
      description: 'Models within this group: Gemini Flash, Gemini Pro',
      buckets: [
        { bucketId: 'gemini-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', resetTime: AG_RESET_WEEK, remainingFraction: 0.583 },
        { bucketId: 'gemini-5h', displayName: 'Five Hour Limit Remaining', window: '5h', resetTime: AG_RESET_5H, remainingFraction: 0.853 }
      ]
    },
    {
      displayName: 'Claude and GPT models',
      buckets: [
        { bucketId: 'claude-weekly', displayName: 'Weekly Limit Remaining', window: 'weekly', resetTime: AG_RESET_WEEK, remainingFraction: 0.2 },
        { bucketId: 'claude-5h', displayName: 'Five Hour Limit Remaining', window: '5h', resetTime: AG_RESET_5H, remainingFraction: 0.9 }
      ]
    }
  ]
}
const X_WIN = [
  { name: 'Gemini Models · 本周', used: 0, percent: 41.7, unit: 'percent', resetAt: AG_RESET_WEEK, note: 'Weekly Limit Remaining' },
  { name: 'Gemini Models · 5小时', used: 0, percent: 14.7, unit: 'percent', resetAt: AG_RESET_5H, note: 'Five Hour Limit Remaining' },
  { name: 'Claude and GPT models · 本周', used: 0, percent: 80, unit: 'percent', resetAt: AG_RESET_WEEK, note: 'Weekly Limit Remaining' },
  { name: 'Claude and GPT models · 5小时', used: 0, percent: 10, unit: 'percent', resetAt: AG_RESET_5H, note: 'Five Hour Limit Remaining' }
]

const X_LOAD_CALL = {
  url: AG_LOAD,
  auth: `Bearer ${AG_TOKEN}`,
  accept: 'application/json',
  method: 'POST',
  contentType: 'application/json',
  body: AG_LOAD_BODY
}
const X_QUOTA_CALL = {
  url: AG_QUOTA,
  auth: `Bearer ${AG_TOKEN}`,
  accept: 'application/json',
  method: 'POST',
  contentType: 'application/json',
  body: AG_QUOTA_BODY
}

// 代码适配器自己声明 kind，但不声明 mark（实例绑定层补，见 N 节）
const agOk = (body = {}) => ok({ kind: 'coding', mark: null, ...body })
const agErr = (detail) => ({ ...err(detail), kind: 'coding' })
const agNodata = (detail) => ({ ...nodata(detail), kind: 'coding' })

/** X 段专用的检查器：走 makeRichRequest（富投影，断言得了 method / body）+ 凭据与 setKey 探针 */
async function checkAntigravity(label, { adapter, routes, expect, key = null }) {
  const inst = makeRichRequest(routes)
  const keyIds = []
  const setKeys = []
  const snap = await adapter.collect(
    makeCtx({ key, request: inst.request, onKey: (id) => keyIds.push(id), onSetKey: (id, v) => setKeys.push([id, v]) })
  )
  eq(project(snap), expect.snap, label)
  if (expect.call) eq(inst.list, [expect.call], `${label} · 请求`)
  if (expect.calls) eq(inst.list, expect.calls, `${label} · 请求序列`)
  if (expect.keyIds) eq(keyIds, expect.keyIds, `${label} · 凭据查询 id`)
  return { snap, list: inst.list, keyIds, setKeys }
}

// 凭据隔离：ANTIGRAVITY_KEYCHAIN 置空（关掉真 Keychain exec），TOKEN_FILE 指向
// 临时文件，HOME 指向空目录（否则默认路径的真文件会污染断言，与 V/W 同一手法）。
// X 段是文件最后一段，改 env 不影响任何既有段；段末恢复原值。
const AG_TMP = mkdtempSync(joinPath(tmpdir(), 'bd-antigravity-'))
const AG_EMPTY = mkdtempSync(joinPath(tmpdir(), 'bd-antigravity-empty-'))
const AG_TOKEN_FILE = joinPath(AG_TMP, 'antigravity-oauth-token')
writeFileSync(
  AG_TOKEN_FILE,
  JSON.stringify({ token: { access_token: AG_TOKEN, refresh_token: 'fake-refresh-for-tests', expiry: '2026-10-03T00:00:00Z' } })
)
const savedAgKc = process.env.ANTIGRAVITY_KEYCHAIN
const savedAgFile = process.env.ANTIGRAVITY_TOKEN_FILE
const savedHomeAg = process.env.HOME
process.env.ANTIGRAVITY_KEYCHAIN = ''
process.env.ANTIGRAVITY_TOKEN_FILE = AG_TOKEN_FILE
process.env.HOME = AG_EMPTY

eq(antigravityTokenFile(), AG_TOKEN_FILE, 'X0 ANTIGRAVITY_TOKEN_FILE 被识别（凭据探测可注入）')
eq(await readAntigravityToken(), { token: AG_TOKEN, source: 'file' }, 'X0b token 文件被读出（{ token.access_token } 形状）')
delete process.env.ANTIGRAVITY_TOKEN_FILE
eq(
  antigravityTokenFile(),
  joinPath(AG_EMPTY, '.gemini', 'antigravity-cli', 'antigravity-oauth-token'),
  'X0c 默认路径落在 ~/.gemini/antigravity-cli/antigravity-oauth-token（HOME 重定向可覆盖）'
)
process.env.ANTIGRAVITY_TOKEN_FILE = AG_TOKEN_FILE
eq(parseQuotaSummary(AG_QUOTA_OK)?.length, 4, 'X0d 前置：纯函数 parseQuotaSummary 直接可用（plan-utils 模式）')

const x1 = await checkAntigravity('X1 happy path：2 组 × 2 窗口 + plan 取 paidTier', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: AG_QUOTA_OK }],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '本机登录态自动读取（token 文件）' }),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})
eq(x1.snap.dataQuality, 'official', 'X1b 成功时 dataQuality === official')
vok(x1.snap.degradedReason === undefined, 'X1c 适配器不写 degradedReason（那是 applyCachePolicy 的活）')
vok(x1.snap.windows.every((w) => !('limit' in w)), 'X1d 不硬造 limit（纯百分比口径，字段省略）')
vok(!JSON.stringify(x1.snap).includes('ya29'), 'X1e 快照里无 token 明文')
eq(x1.setKeys.length, 0, 'X1f 成功路径不调 setKey（锁住不刷新不回写，AC8）')
eq(new Set(x1.snap.windows.map((w) => w.name)).size, 4, 'X1g 四窗口名互异（组名前缀，D7 冻结）')

const x2a = await checkAntigravity('X2a groups 在 response 下：解析出同结果', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: { response: { groups: AG_QUOTA_OK.groups } } }],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '本机登录态自动读取（token 文件）' }),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})
eq(project(x2a.snap), project(x1.snap), 'X2a2 与顶层写法完全同结果（AC12 冻结）')
const x2b = await checkAntigravity('X2b groups 在 summary 下：解析出同结果', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: { summary: { groups: AG_QUOTA_OK.groups } } }],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '本机登录态自动读取（token 文件）' }),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})
eq(project(x2b.snap), project(x1.snap), 'X2b2 与顶层写法完全同结果（AC12 冻结）')

/** 同一组数字，换两种 fraction 写法（蛇形 / case-value） */
const AG_QUOTA_FRAC = {
  groups: [
    {
      displayName: 'Gemini Models',
      buckets: [
        { displayName: 'Weekly Limit Remaining', window: 'weekly', resetTime: AG_RESET_WEEK, remaining_fraction: 0.583 },
        { displayName: 'Five Hour Limit Remaining', window: '5h', resetTime: AG_RESET_5H, remaining: { case: 'remainingFraction', value: 0.853 } }
      ]
    },
    {
      displayName: 'Claude and GPT models',
      buckets: [
        { displayName: 'Weekly Limit Remaining', window: 'weekly', resetTime: AG_RESET_WEEK, remaining: { case: 'remainingFraction', value: 0.2 } },
        { displayName: 'Five Hour Limit Remaining', window: '5h', resetTime: AG_RESET_5H, remaining_fraction: 0.9 }
      ]
    }
  ]
}
const x3 = await checkAntigravity('X3 蛇形 / case-value 写法：解析出同结果', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: AG_QUOTA_FRAC }],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '本机登录态自动读取（token 文件）' }),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})
eq(project(x3.snap), project(x1.snap), 'X3b 三种 fraction 写法完全同结果（AC13 冻结）')

await checkAntigravity('X4 越界/非数字 fraction 的 bucket 被跳过（不 clamp）', {
  adapter: antigravityAdapter,
  routes: [
    { url: AG_LOAD, body: AG_LOAD_OK },
    {
      url: AG_QUOTA,
      body: {
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              { displayName: 'Weekly Limit Remaining', window: 'weekly', resetTime: AG_RESET_WEEK, remainingFraction: 0.583 },
              { displayName: '坏桶 1', window: 'weekly', resetTime: AG_RESET_WEEK, remainingFraction: 1.5 },
              { displayName: '坏桶 2', window: 'weekly', resetTime: AG_RESET_WEEK, remainingFraction: -0.1 },
              { displayName: '坏桶 3', window: 'weekly', resetTime: AG_RESET_WEEK, remainingFraction: 'lots' }
            ]
          }
        ]
      }
    }
  ],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: [X_WIN[0]], detail: '本机登录态自动读取（token 文件）' }),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})

const X4B_BODY = {
  groups: [{ displayName: 'Gemini Models', buckets: [{ displayName: '坏桶', window: 'weekly', remainingFraction: 1.5 }] }]
}
const x4b = await checkAntigravity('X4b 所有 bucket 都无可用 fraction → errSnap（不是 ok + 空窗口）', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: X4B_BODY }],
  expect: {
    snap: agErr(`响应格式未识别：${JSON.stringify(X4B_BODY).slice(0, 160)}`),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})

const x5 = await checkAntigravity('X5 resetTime 非法 → 该窗口 resetAt 字段省略，不报错', {
  adapter: antigravityAdapter,
  routes: [
    { url: AG_LOAD, body: AG_LOAD_OK },
    {
      url: AG_QUOTA,
      body: { groups: [{ displayName: 'Gemini Models', buckets: [{ displayName: 'Weekly Limit Remaining', window: 'weekly', resetTime: 'not-a-time', remainingFraction: 0.5 }] }] }
    }
  ],
  expect: {
    snap: agOk({
      source: 'Antigravity 接口',
      plan: 'Google AI Pro',
      windows: [{ name: 'Gemini Models · 本周', used: 0, percent: 50, unit: 'percent', note: 'Weekly Limit Remaining' }],
      detail: '本机登录态自动读取（token 文件）'
    }),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})
vok(!('resetAt' in x5.snap.windows[0]), 'X5b resetAt 键整个不存在（stable 会吞 undefined，所以直接查键）')

const X6_BODY = { foo: 1 }
const x6 = await checkAntigravity('X6 groups 缺失 → errSnap + 160 字符预览', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: X6_BODY }],
  expect: {
    snap: agErr(`响应格式未识别：${JSON.stringify(X6_BODY).slice(0, 160)}`),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})

await checkAntigravity('X7 未知 window 值原样透传（monthly 不报错不丢弃）', {
  adapter: antigravityAdapter,
  routes: [
    { url: AG_LOAD, body: AG_LOAD_OK },
    {
      url: AG_QUOTA,
      body: { groups: [{ displayName: 'Gemini Models', buckets: [{ displayName: 'Monthly Limit Remaining', window: 'monthly', resetTime: AG_RESET_WEEK, remainingFraction: 0.25 }] }] }
    }
  ],
  expect: {
    snap: agOk({
      source: 'Antigravity 接口',
      plan: 'Google AI Pro',
      windows: [{ name: 'Gemini Models · monthly', used: 0, percent: 75, unit: 'percent', resetAt: AG_RESET_WEEK, note: 'Monthly Limit Remaining' }],
      detail: '本机登录态自动读取（token 文件）'
    }),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})

// X8：三源全空 → noDataSnap（ANTIGRAVITY_KEYCHAIN 删除后走真 security exec，
// 条目不存在即失败跳过；TOKEN_FILE 指向不存在的文件；getKey 给 null）
delete process.env.ANTIGRAVITY_KEYCHAIN
process.env.ANTIGRAVITY_TOKEN_FILE = joinPath(AG_EMPTY, 'no-token')
const x8 = await checkAntigravity('X8 未配置：noDataSnap 且点名登录入口', {
  adapter: antigravityAdapter,
  routes: [],
  key: null,
  expect: {
    snap: agNodata('未找到 Antigravity 凭据（请先在 Antigravity 或 agy 中登录一次）'),
    calls: [],
    keyIds: ['antigravity']
  }
})
eq(x8.snap.dataQuality, undefined, 'X8b 失败路径 dataQuality 必须是 undefined（ADR-0002）')
vok(
  String(x8.snap.detail).includes('Antigravity') && String(x8.snap.detail).includes('agy'),
  'X8c 文案点名登录入口（Antigravity / agy）'
)
process.env.ANTIGRAVITY_KEYCHAIN = ''
process.env.ANTIGRAVITY_TOKEN_FILE = AG_TOKEN_FILE

const x9 = await checkAntigravity('X9 loadCodeAssist 401 → 重登录文案', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, status: 401, body: { error: 'unauthorized' } }],
  expect: {
    snap: agErr('Antigravity 凭据已失效（HTTP 401）：请在 Antigravity 中重新登录'),
    call: X_LOAD_CALL
  }
})
eq(x9.snap.dataQuality, undefined, 'X9b 失败路径 dataQuality 必须是 undefined')
vok(!x9.list.some((c) => c.url.includes('oauth2')), 'X9c 请求序列里没有 oauth2 token 端点（锁住"不刷新"，AC6）')
eq(x9.setKeys.length, 0, 'X9d 错误路径也不调 setKey')
eq(x9.list.length, 1, 'X9e 401 不触发 host 回退（仍是一次请求，AC23 一半）')

const x10 = await checkAntigravity('X10 手动粘贴优先级最低：本机文件有值时用文件的', {
  adapter: antigravityAdapter,
  key: AG_TOKEN_MANUAL,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: AG_QUOTA_OK }],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '本机登录态自动读取（token 文件）' }),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})
eq(x10.list[0].auth, `Bearer ${AG_TOKEN}`, 'X10b 赢的是 token 文件那份凭据（不是手动粘贴的）')

// X10c：本机文件全空时手动粘贴兜底（plan 照常从服务端来，保持有值）
process.env.ANTIGRAVITY_TOKEN_FILE = joinPath(AG_EMPTY, 'no-token')
const X_MANUAL_LOAD = { ...X_LOAD_CALL, auth: `Bearer ${AG_TOKEN_MANUAL}` }
const X_MANUAL_QUOTA = { ...X_QUOTA_CALL, auth: `Bearer ${AG_TOKEN_MANUAL}` }
await checkAntigravity('X10c 本机文件全空时手动粘贴兜底', {
  adapter: antigravityAdapter,
  key: AG_TOKEN_MANUAL,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: AG_QUOTA_OK }],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '手动配置的凭据' }),
    calls: [X_MANUAL_LOAD, X_MANUAL_QUOTA]
  }
})
process.env.ANTIGRAVITY_TOKEN_FILE = AG_TOKEN_FILE

// X11：Keychain 值带 go-keyring-base64: 前缀 → 剥前缀后可用
process.env.ANTIGRAVITY_KEYCHAIN =
  'go-keyring-base64:' + Buffer.from(JSON.stringify({ token: { access_token: AG_TOKEN_KC } }), 'utf-8').toString('base64')
const X_KC_LOAD = { ...X_LOAD_CALL, auth: `Bearer ${AG_TOKEN_KC}` }
const X_KC_QUOTA = { ...X_QUOTA_CALL, auth: `Bearer ${AG_TOKEN_KC}` }
await checkAntigravity('X11 Keychain 前缀值可用（优先级高于 token 文件）', {
  adapter: antigravityAdapter,
  key: AG_TOKEN_MANUAL,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: AG_QUOTA_OK }],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '本机登录态自动读取（Keychain）' }),
    calls: [X_KC_LOAD, X_KC_QUOTA]
  }
})
process.env.ANTIGRAVITY_KEYCHAIN = JSON.stringify({ token: { access_token: AG_TOKEN_KC } })
await checkAntigravity('X11b Keychain 裸 JSON 值同样可用', {
  adapter: antigravityAdapter,
  key: null,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, body: AG_QUOTA_OK }],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '本机登录态自动读取（Keychain）' }),
    calls: [X_KC_LOAD, X_KC_QUOTA]
  }
})
process.env.ANTIGRAVITY_KEYCHAIN = ''

const x13 = await checkAntigravity('X13 loadCodeAssist 未给 project → errSnap（假 100% 陷阱截停）', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, body: { currentTier: { id: 'free-tier' }, cloudaicompanionProject: '' } }],
  expect: {
    snap: agErr('服务端未返回配额归属项目（loadCodeAssist 未给出 cloudaicompanionProject）：为避免假 100% 剩余，本轮不报数字'),
    call: X_LOAD_CALL
  }
})
eq(x13.list.length, 1, 'X13b project 为空时只发了一个请求（quota 没发，D6 冻结）')
eq(x13.list[0].url, AG_LOAD, 'X13c 唯一的请求是 loadCodeAssist')

const x14a = await checkAntigravity('X14a 403 + SUBSCRIPTION_REQUIRED → 无有效订阅', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, status: 403, body: { error: { code: 403, reason: 'SUBSCRIPTION_REQUIRED' } } }],
  expect: {
    snap: agErr('当前账号无有效 Antigravity 订阅（免费档可能不提供额度接口）'),
    call: X_LOAD_CALL
  }
})
await checkAntigravity('X14b 403 + VALIDATION_REQUIRED → 完成验证', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, status: 403, body: { error: { code: 403, reason: 'VALIDATION_REQUIRED' } } }],
  expect: {
    snap: agErr('Google 账号需完成验证（VALIDATION_REQUIRED）：请按 Google 提示完成验证后重试'),
    call: X_LOAD_CALL
  }
})
await checkAntigravity('X14c 403 其他 reason → 透传 reason 字段，不自己编', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, status: 403, body: { error: { code: 403, reason: 'BILLING_DISABLED' } } }],
  expect: {
    snap: agErr('Antigravity 接口拒绝访问（HTTP 403）：BILLING_DISABLED'),
    call: X_LOAD_CALL
  }
})
await checkAntigravity('X14d quota 端点 403 同样走同一套文案', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, body: AG_LOAD_OK }, { url: AG_QUOTA, status: 403, body: { error: { reason: 'BILLING_DISABLED' } } }],
  expect: {
    snap: agErr('Antigravity 接口拒绝访问（HTTP 403）：BILLING_DISABLED'),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})

const x15 = await checkAntigravity('X15 429 → 限流文案；body 里有 retryAfter 时进 detail', {
  adapter: antigravityAdapter,
  routes: [
    { url: AG_LOAD, body: AG_LOAD_OK },
    { url: AG_QUOTA, status: 429, body: { error: { code: 429, message: 'Quota exceeded' }, retryAfter: '30' } }
  ],
  expect: {
    snap: agErr('Antigravity 配额接口限流（HTTP 429，30 秒后重试）：稍后将自动重试'),
    calls: [X_LOAD_CALL, X_QUOTA_CALL]
  }
})
vok(String(x15.snap.detail).includes('30'), 'X15b Retry-After 的值进了 detail')
await checkAntigravity('X15c 429 无 retryAfter → 基础限流文案', {
  adapter: antigravityAdapter,
  routes: [{ url: AG_LOAD, status: 429, body: {} }],
  expect: {
    snap: agErr('Antigravity 配额接口限流（HTTP 429）：稍后将自动重试'),
    call: X_LOAD_CALL
  }
})

// X16：第一 host 抛错 → 自动试第二 host（每个请求独立从 host1 开始，
// 同一个请求换 host 重发，D9；quota 同样先打 h1，抛错才换 h2）
const AG_LOAD_H2 = `${AG_H2}/v1internal:loadCodeAssist`
const AG_QUOTA_H2 = `${AG_H2}/v1internal:retrieveUserQuotaSummary`
const AG_LOAD_H3 = `${AG_H3}/v1internal:loadCodeAssist`
const X_LOAD_H2 = { ...X_LOAD_CALL, url: AG_LOAD_H2 }
const X_QUOTA_H2 = { ...X_QUOTA_CALL, url: AG_QUOTA_H2 }
await checkAntigravity('X16 第一 base URL 抛错 → 自动试第二 host', {
  adapter: antigravityAdapter,
  routes: [
    { url: AG_LOAD, throw: 'fetch failed' },
    { url: AG_LOAD_H2, body: AG_LOAD_OK },
    { url: AG_QUOTA, throw: 'fetch failed' },
    { url: AG_QUOTA_H2, body: AG_QUOTA_OK }
  ],
  expect: {
    snap: agOk({ source: 'Antigravity 接口', plan: 'Google AI Pro', windows: X_WIN, detail: '本机登录态自动读取（token 文件）' }),
    calls: [X_LOAD_CALL, X_LOAD_H2, X_QUOTA_CALL, X_QUOTA_H2]
  }
})
const x16b = await checkAntigravity('X16b 三 host 全灭 → 请求失败（scheduler 同时置 offline）', {
  adapter: antigravityAdapter,
  routes: [
    { url: AG_LOAD, throw: 'fetch failed' },
    { url: AG_LOAD_H2, throw: 'fetch failed' },
    { url: AG_LOAD_H3, throw: 'fetch failed' }
  ],
  expect: {
    snap: agErr('请求失败: fetch failed'),
    calls: [
      X_LOAD_CALL,
      X_LOAD_H2,
      { ...X_LOAD_CALL, url: AG_LOAD_H3 }
    ]
  }
})

// X17：每条失败路径 dataQuality 都是 undefined，且永不出现 local、不写 degradedReason
for (
  const [tag, s] of [
    ['X4b', x4b.snap],
    ['X6', x6.snap],
    ['X8', x8.snap],
    ['X9', x9.snap],
    ['X13', x13.snap],
    ['X14a', x14a.snap],
    ['X15', x15.snap],
    ['X16b', x16b.snap]
  ]
) {
  vok(s.dataQuality === undefined, `X17 ${tag} dataQuality === undefined`)
  vok(s.degradedReason === undefined, `X17b ${tag} 不写 degradedReason`)
  vok(s.dataQuality !== 'local', `X17c ${tag} 永不出现 local`)
}

// ── 注册与目录（AC1–AC4 的静态侧）──
const { CODE_ADAPTERS: X_CODE_ADAPTERS } = await loadTs('src/main/adapters/index.ts')
// ⚠ loadTs 每次重新求值模块：这里拿到的 CODE_ADAPTERS.antigravity 与 X 段直载的
// antigravityAdapter 是两个求值产物，判引用相等恒假 —— 只能判注册字段。
vok(X_CODE_ADAPTERS.antigravity?.id === 'antigravity', 'X18 前置：CODE_ADAPTERS 里找得到 antigravity')
eq(
  { id: X_CODE_ADAPTERS.antigravity?.id, kind: X_CODE_ADAPTERS.antigravity?.kind, builtin: X_CODE_ADAPTERS.antigravity?.builtin },
  { id: 'antigravity', kind: 'coding', builtin: true },
  'X18 CODE_ADAPTERS 注册了 antigravity（与适配器自声明的身份一致）'
)
eq(
  (({ id, name, kind, protocol, localCredential, singleton }) => ({ id, name, kind, protocol, localCredential, singleton }))(
    providers.presetById('antigravity')
  ),
  { id: 'antigravity', name: 'Google Antigravity', kind: 'coding', protocol: 'antigravity', localCredential: true, singleton: true },
  'X18b BUILTIN_PRESETS 有 antigravity 条目（coding + 本机凭据 + 单例）'
)
vok(!('keyHint' in providers.presetById('antigravity')), 'X18c antigravity 预设无 keyHint（本机文件型一致）')
eq(antigravityAdapter.kind, 'coding', 'X18d kind === coding（订阅制 + 滚动窗口 + 重置时间）')
eq(antigravityAdapter.id, 'antigravity', 'X18e preset id == protocol id == mark == antigravity（自定义实例才拿得到 logo）')
{
  const iconsSrc = readFileSync(new URL('../src/renderer/src/provider-icons.ts', import.meta.url), 'utf8')
  vok(iconsSrc.length > 0, 'X18f 前置：读得到 provider-icons.ts 生成物')
  vok(iconsSrc.includes('"antigravity"'), 'X18g 生成物里有 antigravity 键（脚本跑出来的，非手改）')
}

// ── 静态守卫（每条先有前置，否则负向断言会空洞通过）──
const agSrc = readFileSync(new URL('../src/main/adapters/antigravity.ts', import.meta.url), 'utf8')
const agCode = agSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
vok(agCode.length > 0, 'XSG0 前置：读得到 antigravity.ts 去注释源码')
vok(
  /loadCodeAssist/.test(agCode) && /retrieveUserQuotaSummary/.test(agCode) &&
    /daily-cloudcode-pa\.sandbox/.test(agCode) && /cloudcode-pa\.googleapis/.test(agCode),
  'XSG1 前置：两个端点与三个 host 常量都在源码里（下面的守卫不能空洞通过）'
)
vok(
  (agCode.match(/method:\s*'POST'/g) ?? []).length >= 1,
  "XSG2 出网走 method POST（改回 GET 即红，X1 的请求断言兜底）"
)
vok(
  /JSON\.stringify\(\{\s*project\s*\}\)/.test(agCode),
  'XSG3 retrieveUserQuotaSummary 的 body 恰好是 { project }（删掉即红，X1/X13 兜底）'
)
vok(!/setKey/.test(agCode), 'XSG4 未调用/未 import setKey（锁住不刷新不回写；security 只读 exec 不在 ban 范围）')
vok(!/1071006060591|GOCSPX-/.test(agSrc), 'XSG5 无 AGPL 字面量 client_id/secret（全文件查，注释也算）')
eq(PROTOCOLS.antigravity, undefined, 'XSG6 Antigravity 不进 protocols.ts 声明表（N7 额外保险）')
vok(
  !/execFileSync/.test(agCode),
  'XSG7 Keychain **零** execFileSync：同步 spawn 一旦触发 macOS ACL 授权弹窗会永久堵死主进程（2026-10-18 修）'
)
vok(
  /promisify\(execFile\)/.test(agCode) && /timeout:\s*KEYCHAIN_TIMEOUT_MS/.test(agCode) && /KEYCHAIN_TIMEOUT_MS\s*=\s*\d+/.test(agCode),
  'XSG7b 异步 execFile 带有限超时（"永久阻塞"变成"最多等 5 秒"），且有 5 分钟凭据缓存不再每轮 spawn'
)
vok(!/Connect-Protocol-Version/.test(agCode), 'XSG8 不发 Connect-Protocol-Version（Cloud Code 无证据要求它）')
vok(
  /User-Agent/.test(agCode) && /BalanceDeck/.test(agCode),
  'XSG9 User-Agent 可识别自己（不伪装成 antigravity/… 之类）'
)
vok(/go-keyring-base64:/.test(agCode), 'XSG10 剥 go-keyring-base64 前缀（Keychain 登录态可读，X11 兜底）')
vok(!/'local'/.test(agCode), 'XSG11 源码里无 local（本适配器永不出现 local，X17 兜底）')

// 恢复环境（X 段改过的全部 env 还原；临时目录删掉）
if (savedAgKc === undefined) delete process.env.ANTIGRAVITY_KEYCHAIN
else process.env.ANTIGRAVITY_KEYCHAIN = savedAgKc
if (savedAgFile === undefined) delete process.env.ANTIGRAVITY_TOKEN_FILE
else process.env.ANTIGRAVITY_TOKEN_FILE = savedAgFile
if (savedHomeAg === undefined) delete process.env.HOME
else process.env.HOME = savedHomeAg
rmSync(AG_TMP, { recursive: true, force: true })
rmSync(AG_EMPTY, { recursive: true, force: true })

// ═══════════════════════════════════════════════════════════════════════════════
// Y. OpenAI 额度：codex.ts 升级为 wham/usage 主动查询优先、jsonl 转录兜底
// ═══════════════════════════════════════════════════════════════════════════════
console.log('\nY. OpenAI 额度（codex.ts 升级：wham 优先，jsonl 兜底）')

// ── Y 段夹具 ─────────────────────────────────────────────────────────────────
// 来源（二手转录，本机无 ChatGPT Plus/Pro 凭据可抓 —— 逐字标注，不得标「实测」）：
// · 响应形状（plan_type / rate_limit.primary_window-secondary_window /
//   used_percent / limit_window_seconds(18000/604800) / reset_at unix 秒 /
//   secondary_window 为 null 的单窗口形态）取自 CodexBar issue #2900 的 EDU 账号
//   实测样本（检索 2026-10-01）与 gist 摘要（secondary 为 null 时只产一个窗口）
// · 端点/双头（Authorization Bearer + ChatGPT-Account-Id）与凭据文件形状
//   （$CODEX_HOME/auth.json 的 tokens.access_token/tokens.account_id）取自
//   .trellis/tasks/10-01-openai-quota/research/02-endpoints-and-auth.md
// ⚠ 凭据字面量红线（store.ts:13）：token/account_id 全用明显假的占位，不得换成真值。

const { codexAdapter, codexAuthFile, readCodexCreds } = await loadTs('src/main/adapters/codex.ts')
const { bindInstance: yBind } = await loadTs('src/main/adapters/bind-instance.ts')
const { mkdirSync } = await import('node:fs')

const Y_WHAM = 'https://chatgpt.com/backend-api/wham/usage'
const Y_FAKE_TOKEN = 'fake-jwt-for-tests'
const Y_FAKE_ACCOUNT = 'fake-account-id-for-tests'
const Y_NOW_S = Math.floor(NOW.getTime() / 1000)
const Y_RESET_P = Y_NOW_S + 15542
const Y_RESET_S = Y_NOW_S + 417595
const Y_RESET_P_ISO = new Date(Y_RESET_P * 1000).toISOString()
const Y_RESET_S_ISO = new Date(Y_RESET_S * 1000).toISOString()

const Y_WHAM_OK = {
  user_id: 'user-fake-for-tests',
  account_id: Y_FAKE_ACCOUNT,
  email: 'fake-for-tests@example.test',
  plan_type: 'plus',
  rate_limit: {
    allowed: true,
    limit_reached: false,
    primary_window: { used_percent: 14, limit_window_seconds: 18000, reset_after_seconds: 15542, reset_at: Y_RESET_P },
    secondary_window: { used_percent: 33, limit_window_seconds: 604800, reset_after_seconds: 417595, reset_at: Y_RESET_S }
  }
}
const Y_WIN_5H = { name: '5 小时', used: 1000, unit: 'token', percent: 14, resetAt: Y_RESET_P_ISO, note: '服务端真值' }
const Y_WIN_W = { name: '本周', used: 1000, unit: 'token', percent: 33, resetAt: Y_RESET_S_ISO, note: '服务端真值' }
const Y_CALL_FILE = {
  url: Y_WHAM,
  auth: `Bearer ${Y_FAKE_TOKEN}`,
  accept: 'application/json',
  method: 'GET',
  contentType: null,
  body: null,
  accountId: Y_FAKE_ACCOUNT
}

// 代码适配器自己声明 kind，但不声明 mark（实例绑定层补，见 N 节）
const yOk = (body = {}) => ok({ kind: 'coding', mark: null, ...body })
const yErr = (detail) => ({ ...err(detail), kind: 'coding' })
const yNodata = (detail) => ({ ...nodata(detail), kind: 'coding' })

/**
 * callProjectRich 的 Y 段扩展：多记 `ChatGPT-Account-Id`。
 *
 * 为什么另起函数而不是给 callProjectRich 加字段：它是 V/X 段共享的投影，
 * `inst.list` 元素被全等比较 —— 加键会让 V/X 每条请求断言变红
 * （spec/adapters/index.md「给共享夹具加函数而不是改函数」，与 W 段同例）。
 */
function callProjectWham(req) {
  const headers = req.headers ?? {}
  const k = Object.keys(headers).find((x) => x.toLowerCase() === 'chatgpt-account-id')
  return { ...callProjectRich(req), accountId: k ? headers[k] : null }
}

/** 与 makeRichRequest 行为完全相同（同 URL 精确匹配、未覆盖即抛），只是 list 记的是 Y 投影 */
function makeWhamRequest(routes) {
  const list = []
  return {
    list,
    request: async (req) => {
      list.push(callProjectWham(req))
      const r = routes.find((x) => x.url === req.url)
      if (!r) throw new TypeError(`fetch failed（本套件未覆盖的 URL: ${req.url}）`)
      if (r.throw) throw new TypeError(r.throw)
      return { status: r.status ?? 200, text: typeof r.body === 'string' ? r.body : JSON.stringify(r.body) }
    }
  }
}

/** Y 段专用的检查器：走 makeWhamRequest（富投影 + Account-Id，断言得了双头）+ 凭据与 setKey 探针 */
async function checkCodex(label, { adapter, routes, expect, key = null, extras = {} }) {
  const inst = makeWhamRequest(routes)
  const keyIds = []
  const setKeys = []
  const snap = await adapter.collect(
    makeCtx({ key, extras, request: inst.request, onKey: (id) => keyIds.push(id), onSetKey: (id, v) => setKeys.push([id, v]) })
  )
  eq(project(snap), expect.snap, label)
  if (expect.call) eq(inst.list, [expect.call], `${label} · 请求`)
  if (expect.calls) eq(inst.list, expect.calls, `${label} · 请求序列`)
  if (expect.keyIds) eq(keyIds, expect.keyIds, `${label} · 凭据查询 id`)
  return { snap, list: inst.list, keyIds, setKeys }
}

// 凭据隔离：CODEX_HOME 指向临时目录（与 GEMINI_CLI_HOME 同一惯例），
// CODEX_ACCESS_TOKEN 先摘掉（否则真机的 env 会污染「无凭据」断言）。
// Y 段是文件最后一段，改 env 不影响任何既有段；段末恢复原值。
const savedCodexHome = process.env.CODEX_HOME
const savedCodexToken = process.env.CODEX_ACCESS_TOKEN
delete process.env.CODEX_ACCESS_TOKEN

/** CODEX_HOME 夹具：可选假 auth.json + 可选 sessions（rate_limits 行按调用方给） */
function mkCodexHome({ auth = false, sessionLines = null } = {}) {
  const home = mkdtempSync(joinPath(tmpdir(), 'bd-codex-'))
  if (auth) {
    writeFileSync(home + '/auth.json', JSON.stringify({ tokens: { access_token: Y_FAKE_TOKEN, account_id: Y_FAKE_ACCOUNT } }))
  }
  if (sessionLines) {
    const dir = joinPath(home, 'sessions', 's1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(joinPath(dir, 'rollout-1.jsonl'), sessionLines.join('\n') + '\n')
  }
  return home
}
const yRlLine = (iso, total, primary, secondary) =>
  JSON.stringify({
    type: 'event_msg',
    timestamp: iso,
    payload: { type: 'token_count', info: { total_token_usage: { total_tokens: total } }, rate_limits: { primary, secondary } }
  })
const Y_RL = ['2026-09-19T01:00:00.000Z', 1000, { used_percent: 42, resets_in_seconds: 3600 }, { used_percent: 17, resets_in_seconds: 86400 }]
const Y_FROZEN_WINDOWS = [
  { name: '5 小时', used: 1000, unit: 'token', percent: 42, resetAt: '2026-09-19T03:00:00.000Z', note: '服务端真值' },
  { name: '本周', used: 1000, unit: 'token', percent: 17, resetAt: '2026-09-20T02:00:00.000Z', note: '服务端真值' }
]
const Y_FROZEN = yOk({ source: '服务端真值', plan: 'ChatGPT 订阅', windows: Y_FROZEN_WINDOWS })

const Y_HOME_FILE = mkCodexHome({ auth: true, sessionLines: [yRlLine(...Y_RL)] })
process.env.CODEX_HOME = Y_HOME_FILE

eq(codexAuthFile(), joinPath(Y_HOME_FILE, 'auth.json'), 'Y0 CODEX_HOME 被识别（与 codexHome() 同根）')
vok(typeof readCodexCreds === 'function', 'Y0b readCodexCreds 可导出（凭据三源的测试缝）')

// ── Phase 1 冻结"今天"：无 auth 时走的还是老路（AC10/AC11）──
process.env.CODEX_HOME = mkCodexHome({ sessionLines: [yRlLine(...Y_RL)] })
const y10 = await checkCodex('Y10 无 auth + sessions 有 rate_limits → 与今天逐字相同的 official 快照', {
  adapter: codexAdapter,
  routes: [],
  key: null,
  expect: { snap: Y_FROZEN, calls: [] }
})
eq(y10.snap.dataQuality, 'official', 'Y10b jsonl 服务端路径 dataQuality 仍是 official')
eq(y10.list.length, 0, 'Y10c 无凭据时一次出网都没有（wham 根本没试）')

process.env.CODEX_HOME = mkCodexHome()
const y11 = await checkCodex('Y11 无 auth + 无 sessions → nodata（文案提及 sessions 与服务端查询两条路）', {
  adapter: codexAdapter,
  routes: [],
  key: null,
  expect: {
    snap: yNodata('未找到 ~/.codex/sessions 会话记录，且服务端额度不可查（未登录 Codex CLI 或网络异常）'),
    calls: []
  }
})
eq(y11.snap.dataQuality, undefined, 'Y11b nodata 的 dataQuality 是 undefined')

// 本地估算路径同样冻住（sessions 有 token 无 rate_limits → local 三窗口）
process.env.CODEX_HOME = mkCodexHome({
  sessionLines: [
    yRlLine('2026-09-19T01:30:00.000Z', 400, null, null),
    yRlLine('2026-09-19T01:45:00.000Z', 1000, null, null)
  ]
})
const y10b = await checkCodex('Y10d 无 auth + 无 rate_limits → 本机估算三窗口（local 冻结）', {
  adapter: codexAdapter,
  routes: [],
  key: null,
  expect: {
    snap: yOk({
      quality: 'local',
      source: '本机估算',
      windows: [
        { name: '5 小时', used: 1000, unit: 'token', note: '本机估算' },
        { name: '本周（7天）', used: 1000, unit: 'token', note: '本机估算' },
        { name: '本月', used: 1000, unit: 'token', note: '本机估算' }
      ],
      detail: '服务端主动查询不可用（未登录 Codex CLI 或网络异常）；当前为本机 token 统计'
    }),
    calls: []
  }
})
eq(y10b.snap.dataQuality, 'local', 'Y10e 本地估算路径 dataQuality 仍是 local')

// ── wham happy path（AC1/AC2/AC16/AC17/AC19）──
process.env.CODEX_HOME = mkCodexHome({
  auth: true,
  sessionLines: [
    yRlLine('2026-09-19T01:30:00.000Z', 400, null, null),
    yRlLine('2026-09-19T01:45:00.000Z', 1000, null, null)
  ]
})
const y1 = await checkCodex('Y1 happy path：wham 双窗口 + used 回填 + 请求双头全等', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, body: Y_WHAM_OK }],
  key: null,
  expect: {
    snap: yOk({ source: '服务端真值', plan: 'ChatGPT 订阅', windows: [Y_WIN_5H, Y_WIN_W] }),
    call: Y_CALL_FILE
  }
})
eq(y1.snap.dataQuality, 'official', 'Y1b wham 成功时 dataQuality === official')
vok(y1.snap.degradedReason === undefined, 'Y1c 适配器不写 degradedReason（那是 applyCachePolicy 的活）')
vok(!('limit' in y1.snap.windows[0]) && !('limit' in y1.snap.windows[1]), 'Y1d 不硬造 limit（端点只给 percent）')
eq(y1.setKeys.length, 0, 'Y1e 成功路径不调 setKey（不回写 auth.json）')
vok(!JSON.stringify(y1.snap).includes(Y_FAKE_TOKEN), 'Y1f 快照里无 token 明文')
vok(!JSON.stringify(y1.snap).includes(Y_FAKE_ACCOUNT), 'Y1g 快照里无 account_id 明文')

// plan_type 各种值 → plan 恒为 'ChatGPT 订阅'（AC19，不发明 tier 中文名）
for (const pt of ['pro', 'team', 'free', 'education']) {
  await checkCodex(`Y19 plan_type=${pt} → plan 恒为 ChatGPT 订阅`, {
    adapter: codexAdapter,
    routes: [{ url: Y_WHAM, body: { ...Y_WHAM_OK, plan_type: pt } }],
    key: null,
    expect: {
      snap: yOk({ source: '服务端真值', plan: 'ChatGPT 订阅', windows: [Y_WIN_5H, Y_WIN_W] }),
      call: Y_CALL_FILE
    }
  })
}

// ── 窗口形态（AC3/AC4/AC5）──
process.env.CODEX_HOME = mkCodexHome({ auth: true })
await checkCodex('Y2 secondary_window 为 null → 只一个窗口（不造第二个）', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, body: { plan_type: 'plus', rate_limit: { primary_window: { used_percent: 14, limit_window_seconds: 18000, reset_at: Y_RESET_P }, secondary_window: null } } }],
  key: null,
  expect: {
    snap: yOk({
      source: '服务端真值',
      plan: 'ChatGPT 订阅',
      windows: [{ name: '5 小时', used: 0, unit: 'token', percent: 14, resetAt: Y_RESET_P_ISO, note: '服务端真值' }]
    }),
    call: Y_CALL_FILE
  }
})

await checkCodex("Y3 未知秒数 86400 → '24 小时'（算术推导，不硬编码不报错）", {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, body: { plan_type: 'plus', rate_limit: { primary_window: { used_percent: 50, limit_window_seconds: 86400, reset_at: Y_RESET_P }, secondary_window: null } } }],
  key: null,
  expect: {
    snap: yOk({
      source: '服务端真值',
      plan: 'ChatGPT 订阅',
      windows: [{ name: '24 小时', used: 0, unit: 'token', percent: 50, resetAt: Y_RESET_P_ISO, note: '服务端真值' }]
    }),
    call: Y_CALL_FILE
  }
})

await checkCodex('Y4 primary 缺 used_percent → 该窗口跳过，只出 secondary', {
  adapter: codexAdapter,
  routes: [
    {
      url: Y_WHAM,
      body: {
        plan_type: 'plus',
        rate_limit: {
          primary_window: { limit_window_seconds: 18000, reset_at: Y_RESET_P },
          secondary_window: { used_percent: 33, limit_window_seconds: 604800, reset_at: Y_RESET_S }
        }
      }
    }
  ],
  key: null,
  expect: {
    snap: yOk({
      source: '服务端真值',
      plan: 'ChatGPT 订阅',
      windows: [{ name: '本周', used: 0, unit: 'token', percent: 33, resetAt: Y_RESET_S_ISO, note: '服务端真值' }]
    }),
    call: Y_CALL_FILE
  }
})

// ── 失败 → 回退 jsonl（AC5 后半/AC7/AC8/AC9：今天什么样还什么样）──
process.env.CODEX_HOME = Y_HOME_FILE
await checkCodex('Y5 两窗口都缺 used_percent → 走 jsonl 回退（不是 percent:0）', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, body: { plan_type: 'plus', rate_limit: { primary_window: {}, secondary_window: {} } } }],
  key: null,
  expect: { snap: Y_FROZEN, call: Y_CALL_FILE }
})

const y6 = await checkCodex('Y6 401 → errSnap 含 codex login（有旧快照也不回退）', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, status: 401, body: { error: 'unauthorized' } }],
  key: null,
  expect: {
    snap: yErr('Codex 凭据已失效（HTTP 401）：请运行 `codex login` 重新登录'),
    call: Y_CALL_FILE
  }
})
eq(y6.snap.dataQuality, undefined, 'Y6b 错误路径 dataQuality 是 undefined')
eq(y6.setKeys.length, 0, 'Y6c 错误路径也不调 setKey')

await checkCodex('Y7 429 → 静默走 jsonl（官方 frozen 快照）', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, status: 429, body: {} }],
  key: null,
  expect: { snap: Y_FROZEN, call: Y_CALL_FILE }
})

await checkCodex('Y8a 404 → 静默走 jsonl', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, status: 404, body: {} }],
  key: null,
  expect: { snap: Y_FROZEN, call: Y_CALL_FILE }
})

await checkCodex('Y8b 抛错（断网）→ 静默走 jsonl', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, throw: 'fetch failed' }],
  key: null,
  expect: { snap: Y_FROZEN, call: Y_CALL_FILE }
})

await checkCodex('Y9 形状认不出（无 rate_limit）→ 静默走 jsonl（漂移韧性）', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, body: { somethingElse: 1 } }],
  key: null,
  expect: { snap: Y_FROZEN, call: Y_CALL_FILE }
})

// 失败路径的 dataQuality 都是 undefined（AC20：用无可用数据的家底测终端失败）
process.env.CODEX_HOME = mkCodexHome({ auth: true, sessionLines: ['{"type":"session_meta","timestamp":"2026-09-19T01:00:00.000Z"}'] })
const y9b = await checkCodex('Y9b 形状认不出 + 无 sessions → errSnap（不是 ok + 空窗口）', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, body: { somethingElse: 1 } }],
  key: null,
  expect: {
    snap: yErr('会话记录中无用量数据；服务端主动查询不可用（未登录 Codex CLI 或网络异常）'),
    call: Y_CALL_FILE
  }
})
process.env.CODEX_HOME = mkCodexHome({ auth: true })
const y8c = await checkCodex('Y8c 抛错 + 无 sessions → nodata', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, throw: 'fetch failed' }],
  key: null,
  expect: {
    snap: yNodata('未找到 ~/.codex/sessions 会话记录，且服务端额度不可查（未登录 Codex CLI 或网络异常）'),
    call: Y_CALL_FILE
  }
})
for (const [tag, s] of [['Y6', y6.snap], ['Y9b', y9b.snap], ['Y8c', y8c.snap], ['Y11', y11.snap]]) {
  vok(s.dataQuality === undefined, `Y20 ${tag} dataQuality === undefined`)
  vok(s.degradedReason === undefined, `Y20b ${tag} 不写 degradedReason`)
  vok(s.dataQuality !== 'local', `Y20c ${tag} 永不出现 local`)
}

// ── 凭据三源：手动粘贴 + env（AC12/AC13）──
const Y_MANUAL_TOKEN = 'manual-fake-jwt-for-tests'
const Y_MANUAL_ACCOUNT = '123e4567-e89b-42d3-a456-426614174000'
const yInst = {
  id: 'inst-codex-1',
  name: 'Codex 手动',
  presetId: 'codex',
  protocol: 'codex',
  kind: 'coding',
  baseUrl: '',
  builtin: true,
  enabled: true,
  createdAt: AT
}
process.env.CODEX_HOME = mkCodexHome()
const y12 = await checkCodex('Y12 手动 token + extras accountId → wham 成功（经实例绑定）', {
  adapter: yBind(codexAdapter, yInst),
  routes: [{ url: Y_WHAM, body: Y_WHAM_OK }],
  key: Y_MANUAL_TOKEN,
  extras: { 'accountId:codex': Y_MANUAL_ACCOUNT },
  expect: {
    snap: {
      status: 'ok',
      quality: 'official',
      kind: 'coding',
      builtin: true,
      mark: 'codex',
      source: '服务端真值',
      plan: 'ChatGPT 订阅',
      dataAt: AT,
      windows: [
        { name: '5 小时', used: 0, unit: 'token', percent: 14, resetAt: Y_RESET_P_ISO, note: '服务端真值' },
        { name: '本周', used: 0, unit: 'token', percent: 33, resetAt: Y_RESET_S_ISO, note: '服务端真值' }
      ],
      detail: null,
      failureReason: null
    },
    call: {
      url: Y_WHAM,
      auth: `Bearer ${Y_MANUAL_TOKEN}`,
      accept: 'application/json',
      method: 'GET',
      contentType: null,
      body: null,
      accountId: Y_MANUAL_ACCOUNT
    },
    keyIds: ['inst-codex-1']
  }
})
eq({ id: y12.snap.id, name: y12.snap.name }, { id: 'inst-codex-1', name: 'Codex 手动' }, 'Y12b 快照的 id/name 换成实例身份')
vok(!JSON.stringify(y12.snap).includes(Y_MANUAL_TOKEN), 'Y12c 快照里无手动 token 明文')
vok(!JSON.stringify(y12.snap).includes(Y_MANUAL_ACCOUNT), 'Y12d 快照里无 accountId 明文')

process.env.CODEX_ACCESS_TOKEN = 'env-fake-jwt-for-tests'
process.env.CODEX_HOME = mkCodexHome()
const y13 = await checkCodex('Y13 env token → wham 成功；无 account_id 时请求无 Account-Id 头但照发', {
  adapter: codexAdapter,
  routes: [{ url: Y_WHAM, body: Y_WHAM_OK }],
  key: null,
  expect: {
    snap: yOk({
      source: '服务端真值',
      plan: 'ChatGPT 订阅',
      windows: [
        { name: '5 小时', used: 0, unit: 'token', percent: 14, resetAt: Y_RESET_P_ISO, note: '服务端真值' },
        { name: '本周', used: 0, unit: 'token', percent: 33, resetAt: Y_RESET_S_ISO, note: '服务端真值' }
      ]
    }),
    call: {
      url: Y_WHAM,
      auth: 'Bearer env-fake-jwt-for-tests',
      accept: 'application/json',
      method: 'GET',
      contentType: null,
      body: null,
      accountId: null
    }
  }
})
vok(!JSON.stringify(y13.snap).includes('env-fake-jwt'), 'Y13b 快照里无 env token 明文')
delete process.env.CODEX_ACCESS_TOKEN

// ── 静态守卫（每条先有前置，否则负向断言会空洞通过）──
const codexSrc = readFileSync(new URL('../src/main/adapters/codex.ts', import.meta.url), 'utf8')
const codexCode = codexSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
vok(codexCode.length > 0, 'YSG0 前置：读得到 codex.ts 去注释源码')
vok(
  /backend-api\/wham\/usage/.test(codexCode) && /readJson/.test(codexCode) && /ChatGPT-Account-Id/.test(codexCode),
  'YSG1 前置：wham 端点 + readJson + Account-Id 头都在源码里（下面的守卫不能空洞通过）'
)
vok(/readJson\(\s*ctx\s*,\s*WHAM_URL/.test(codexCode), 'YSG2 wham 出网走 readJson（可注入；AC18）')
vok(!/fetch\s*\(/.test(codexCode), 'YSG3 源码里无裸 fetch（出网能力可注入）')
vok(!/writeFile/.test(codexCode), 'YSG4 源码里无 writeFile（不碰 auth.json；AC15）')
vok(!/setKey/.test(codexCode), 'YSG5 源码里无 setKey（无自愈回写；AC15）')
vok(/codex login/.test(codexCode), 'YSG6 401 文案含 codex login（AC6 的静态侧）')
eq(PROTOCOLS.codex, undefined, 'YSG7 Codex 不进 protocols.ts 声明表（N7 额外保险；AC21）')

// 恢复环境（Y 段改过的全部 env 还原）
if (savedCodexHome === undefined) delete process.env.CODEX_HOME
else process.env.CODEX_HOME = savedCodexHome
if (savedCodexToken === undefined) delete process.env.CODEX_ACCESS_TOKEN
else process.env.CODEX_ACCESS_TOKEN = savedCodexToken

console.log(`\n通过 ${pass} 项，失败 ${fail} 项`)
process.exit(fail === 0 ? 0 : 1)
