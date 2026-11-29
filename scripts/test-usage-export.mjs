// usage-export CSV / request-logs 解析与窗口聚合纯函数（src/main/adapters/usage-export.ts）
// 用法：node scripts/test-usage-export.mjs
// loadTs 真源码，不内联实现。
import { resolve } from 'node:path'
import { loadTs } from './lib/load-ts.mjs'

const {
  parseUsageExportCsv,
  parseRequestLogs,
  aggregateExportByWindow,
  aggregateLogsByWindow,
  mergeDualModels
} = await loadTs('src/main/adapters/usage-export.ts')

let pass = 0
let fail = 0
function eq(a, e, label) {
  const ja = JSON.stringify(a), je = JSON.stringify(e)
  if (ja === je) { pass++; console.log(`  ✓ ${label}`) }
  else { fail++; console.log(`  ✗ ${label}\n      实际 ${ja}\n      期望 ${je}`) }
}
function ok(c, label) { if (c) { pass++; console.log(`  ✓ ${label}`) } else { fail++; console.log(`  ✗ ${label}`) } }

const CSV = [
  'day,user_type,user_id,user_name,provider,model,requests,input_tokens,output_tokens,cache_read_tokens,cache_write_5m_tokens,cache_write_1h_tokens,cost_micro_cents,cost_usd',
  '2026-11-29,service_account,svc_1,CI,opencode,hy4-flash-free,493,12079077,246952,120962944,0,0,0,0.00',
  '2026-11-28,member,user_1,a@b.com,opencode-go,deepseek-v4.1-flash,57,402118,31877,880012,0,0,214500000,2.145',
  'bad-line,only,three',
  '2026-11-20,member,user_1,a@b.com,opencode,old-model,10,1,1,1,0,0,1000000,0.01'
].join('\r\n')

console.log('\nA. parseUsageExportCsv')
{
  const rows = parseUsageExportCsv(CSV)
  eq(rows.length, 3, 'A1 坏行跳过、有效行保留')
  eq(rows[0].model, 'hy4-flash-free', 'A2 模型名')
  eq(rows[0].requests, 493, 'A3 请求数')
  eq(rows[0].tokens, 12079077 + 246952 + 120962944, 'A4 tokens 五段求和')
  eq(rows[0].costUsd, 0, 'A5 cost_usd 精确值')
  eq(rows[1].costUsd, 2.145, 'A6 cost_usd 字符串→数')
  eq(parseUsageExportCsv(''), [], 'A7 空 → []')
  eq(parseUsageExportCsv('day,model\n'), [], 'A8 只表头 → []')
}

console.log('\nB. aggregateExportByWindow（含起点日整天）')
{
  const rows = parseUsageExportCsv(CSV)
  // 周期起点 11-21，起点日整天计入 → 11-21/11-28/11-29 计入，11-20 排除
  const agg = aggregateExportByWindow(rows, '2026-11-21', '2026-11-30')
  eq(agg.map((r) => r.model), ['deepseek-v4.1-flash', 'hy4-flash-free'], 'B1 按 day 范围过滤（含起点日、排除旧日）按 cost 降序')
  eq(agg[0].costUsd, 2.145, 'B2 聚合金额')
  eq(agg[0].requests, 57, 'B3 聚合请求数')
  eq(aggregateExportByWindow(rows, '2026-12-01', '2026-12-31'), [], 'B4 无匹配 → []')
}

console.log('\nC. parseRequestLogs + aggregateLogsByWindow（5h 精确）')
{
  const body = { items: [
    // live 实测字段是 cost（USD 浮点），没有 costMicroCents —— C6 锁住这一点
    { startedAt: 1000, model: 'm-a', cost: 0.5, inputTokens: '10', outputTokens: '5', statusCode: 200 },
    { startedAt: 2000, model: 'm-a', cost: 0.3, inputTokens: '8', outputTokens: '2', statusCode: 200 },
    { startedAt: 3000, model: 'm-b', cost: 0.1, inputTokens: '1', outputTokens: '1', statusCode: 200 },
    { startedAt: 9000, model: 'm-out', cost: 999, statusCode: 200 },
    { startedAt: NaN, model: 'bad', statusCode: 200 }
  ] }
  const rows = parseRequestLogs(body)
  eq(rows.length, 4, 'C1 坏 t 行跳过')
  const agg = aggregateLogsByWindow(rows, 0, 5000)
  eq(agg.map((r) => r.model), ['m-a', 'm-b'], 'C2 [since,until) 裁切')
  eq(agg[0].requests, 2, 'C3 请求数按条计')
  eq(agg[0].costUsd, 0.8, 'C4 cost 求和（0.5+0.3，字段是 cost=USD）')
  eq(parseRequestLogs(null), [], 'C5 null → []')
  // 字段名守卫：只给 costMicroCents（错误字段）时必须是 0，防止又读回不存在的字段
  eq(parseRequestLogs({ items: [{ startedAt: 1, model: 'x', costMicroCents: '50000000' }] })[0].cost, 0,
    'C6 costMicroCents 不是 request-logs 字段（live 实测），不得充当 cost')
}

console.log('\nD. mergeDualModels（服务端为准、本机对照、无则 0）')
{
  const server = [
    { model: 'm-a', costUsd: 5, requests: 10, tokens: 100 },
    { model: 'm-b', costUsd: 3, requests: 6, tokens: 60 }
  ]
  const local = [
    { model: 'm-a', cost: 2, requests: 4, tokens: 40, source: 'local' },
    { model: 'm-c', cost: 9, requests: 9, tokens: 90, source: 'local' }
  ]
  const rows = mergeDualModels(server, local)
  eq(rows.map((r) => r.model), ['m-a', 'm-b'], 'D1 集合以服务端为准（本机独有的 m-c 不补入）')
  eq([rows[0].cost, rows[0].localCost], [5, 2], 'D2 同模型服务端为准 + 本机对照')
  eq([rows[1].cost, rows[1].localCost], [3, 0], 'D3 本机没有 → 0')
  eq(mergeDualModels([], local), [], 'D4 服务端空 → []（空表，不显示本机独有）')
}

console.log(`\n结果：${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
