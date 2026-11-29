// 本机按窗口周期聚合每模型明细的纯函数（src/main/adapters/local-period.ts）
// 用法：node scripts/test-local-period.mjs
// 全部经 loadTs 加载真实源码，不内联实现（内联过的测试漂移过，见 test-percent.mjs）。
import { resolve } from 'node:path'
import { loadTs } from './lib/load-ts.mjs'

const ROOT = resolve(import.meta.dirname, '..')
const { modelRowsInPeriod } = await loadTs('src/main/adapters/local-period.ts')

let pass = 0
let fail = 0
function eq(actual, expected, label) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a === e) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}\n      实际: ${a}\n      期望: ${e}`)
  }
}
function ok(cond, label) {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}`)
  }
}

const START = Date.parse('2026-11-21T01:25:47Z') // 订阅周期起点（实测值）
const NOW = Date.parse('2026-11-29T17:00:00Z')
const pt = (t, cost, tokens, model) => ({ t, cost, tokens, model })
const stats = (pts) => ({ pts, byModel: new Map() })

console.log('\nA. 按 [since, now) 裁切并聚合')
eq(
  modelRowsInPeriod(stats([pt(START + 1, 1, 10, 'm-a'), pt(START + 2, 2, 20, 'm-a'), pt(START + 3, 4, 40, 'm-b')]), START, NOW),
  [
    { model: 'm-b', cost: 4, tokens: 40, source: 'local' },
    { model: 'm-a', cost: 3, tokens: 30, source: 'local' }
  ],
  'A1 同模型累加、按 cost 降序、标本机来源'
)
eq(
  modelRowsInPeriod(
    stats([
      pt(START - 1, 99, 99, 'before'),
      pt(START, 1, 1, 'at-start'),
      pt(NOW, 99, 99, 'at-now'),
      pt(NOW + 1, 99, 99, 'after')
    ]),
    START,
    NOW
  ),
  [{ model: 'at-start', cost: 1, tokens: 1, source: 'local' }],
  'A2 左闭右开：等于起点计入、等于/超过 now 排除'
)
eq(
  modelRowsInPeriod(stats([pt(START + 1, 1, 1, ''), pt(START + 2, 2, 2, 'ok')]), START, NOW),
  [{ model: 'ok', cost: 2, tokens: 2, source: 'local' }],
  'A3 空 model 跳过'
)
eq(
  modelRowsInPeriod(
    stats([pt(START + 1, 1, 1, 'a'), pt(START + 2, 2, 2, 'b'), pt(START + 3, 3, 3, 'c')]),
    START,
    NOW,
    2
  ).map((r) => r.model),
  ['c', 'b'],
  'A4 topN 截断'
)

console.log('\nB. 缺失与脏值保持诚实')
eq(modelRowsInPeriod(null, START, NOW), [], 'B1 null stats → []')
eq(modelRowsInPeriod(undefined, START, NOW), [], 'B2 undefined stats → []')
eq(modelRowsInPeriod(stats([]), START, NOW), [], 'B3 无采样 → []（不补 0）')
eq(modelRowsInPeriod(stats([pt(START - 1, 5, 5, 'old')]), START, NOW), [], 'B4 全部在窗口外 → []')
eq(modelRowsInPeriod(stats([pt(START + 1, 5, 5, 'x')]), NaN, NOW), [], 'B5 NaN 起点 → []')
eq(modelRowsInPeriod(stats([pt(START + 1, 5, 5, 'x')]), START, Infinity), [], 'B6 Infinity 上界 → []')
eq(modelRowsInPeriod(stats([pt(START + 1, 5, 5, 'x')]), NOW, START), [], 'B7 起点晚于上界 → []')
eq(
  modelRowsInPeriod(stats([pt(START + 1, NaN, 5, 'x'), pt(START + 2, 2, Infinity, 'x')]), START, NOW),
  [{ model: 'x', cost: 2, tokens: 5, source: 'local' }],
  'B8 脏 cost/tokens 不污染聚合（有效 tokens 保留、NaN/Infinity 不累加）'
)
eq(
  modelRowsInPeriod(stats([pt(START + 1, 1, 1, 'a'), pt(START + 2, 2, 2, 'b')]), START, NOW, 0).length,
  1,
  'B9 脏 topN 落向 1'
)

console.log(`\n结果：${pass} pass / ${fail} fail`)
process.exit(fail ? 1 : 0)
