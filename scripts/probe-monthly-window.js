// 一次性实测：opencode「本月」详情到底该用哪个周期口径。
//
// 对比四种取法的金额/请求总数：
//   ① go/status 的 month meter（订阅周期真值，UI 上方用量条用的就是这个）
//   ② usage/models?range=30d（当前「显示详情」用的口径，无 since）
//   ③ usage/models?range=30d&since=<月起点>（验证服务端 since 是否仍被钳制）
//   ④ usage/cost-by-day?range=30d&bucket=day 按 [月起点, +∞) 累加（能否用它修正总额）
//
// 用法：npx electron scripts/probe-monthly-window.js
// 不打印任何 cookie / key 明文。
const { app, session } = require('electron')
const { join } = require('path')
const os = require('os')
const fs = require('fs')

const ORIGIN = 'https://opencode.ai/console'
const SCALE = 1e8
app.setName('balancedeck')
app.setPath('userData', join(os.homedir(), 'Library', 'Application Support', 'balancedeck'))

function readWid() {
  const p = join(os.homedir(), 'Library', 'Application Support', 'balancedeck', 'secrets.bin')
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8')).extras?.opencodeWorkspaceId || ''
  } catch {
    return ''
  }
}

async function liveCookie() {
  const ses = session.fromPartition('persist:opencode-auth')
  const cookies = await ses.cookies.get({ domain: 'opencode.ai' })
  const rel = cookies.filter((c) => (c.domain || '').replace(/^\./, '') === 'opencode.ai' && c.name && c.value)
  if (!rel.some((c) => c.name === 'auth')) return ''
  return rel.map((c) => `${c.name}=${c.value}`).join('; ')
}

async function getJson(name, url, headers) {
  const ac = new AbortController()
  const t = setTimeout(() => ac.abort(), 15000)
  try {
    const res = await fetch(url, { headers, signal: ac.signal })
    const text = await res.text()
    if (res.status !== 200) {
      console.log(`[${name}] HTTP ${res.status}`)
      return null
    }
    try { return JSON.parse(text) } catch { console.log(`[${name}] 非 JSON`); return null }
  } catch (e) {
    console.log(`[${name}] 失败: ${e.message}`)
    return null
  } finally {
    clearTimeout(t)
  }
}

function sumModels(json) {
  const items = json && json.items
  if (!Array.isArray(items)) return null
  let cost = 0, requests = 0
  for (const it of items) {
    cost += Number(it.totalCostMicroCents || 0) / SCALE
    requests += Number(it.totalRequests || 0)
  }
  return { rows: items.length, cost, requests }
}

app.whenReady().then(async () => {
  let wid = readWid()
  const cookie = await liveCookie()
  console.log('凭据: cookie=' + (cookie ? `有效(${cookie.length})` : '无') + ' wid=' + (wid ? wid.slice(0, 8) + '…' : '无'))
  if (!cookie || !wid) { app.quit(); return }
  const H = { Cookie: cookie, Accept: 'application/json', 'x-org-id': wid }

  // ① 官方月度 meter（订阅周期真值）
  const status = await getJson('go/status', `${ORIGIN}/api/go/status`, H)
  const access = status && status.access
  const month = access && access.meters && access.meters.month
  const monthStart = (month && (month.startsAt || (access && access.startsAt))) || ''
  const monthEnd = (access && access.endsAt) || (month && month.resetsAt) || ''
  console.log('\n══ 官方月度 meter（UI 上方用量条的口径）══')
  console.log('  周期起点:', monthStart || '(缺失)')
  console.log('  周期终点:', monthEnd || '(缺失)')
  console.log('  已用: $' + (Number((month && month.usedMicroCents) || 0) / SCALE).toFixed(2) +
              ' / 限额 $' + (Number((month && month.limitMicroCents) || 0) / SCALE).toFixed(2))
  console.log('  今天:', new Date().toISOString().slice(0, 10), '| 周期已过天数:', monthStart ? Math.floor((Date.now() - Date.parse(monthStart)) / 86400e3) : '?')

  const modelsUrl = (since) =>
    `${ORIGIN}/api/usage/models?range=30d&page=1&pageSize=50` + (since ? `&since=${encodeURIComponent(since)}` : '')

  console.log('\n══ usage/models 各口径（「显示详情」表格数据源）══')
  const a = sumModels(await getJson('models range=30d', modelsUrl(), H))
  if (a) console.log(`  ① range=30d（当前实现）      : $${a.cost.toFixed(2)} / ${a.requests} 次（${a.rows} 行）`)

  const twoDaysAgo = new Date(Date.now() - 2 * 86400e3).toISOString()
  const b = sumModels(await getJson('models since=2天前', modelsUrl(twoDaysAgo), H))
  if (b) console.log(`  ② since=2天前（对照）        : $${b.cost.toFixed(2)} / ${b.requests} 次（${b.rows} 行）`)

  if (monthStart) {
    const c = sumModels(await getJson('models since=月起点', modelsUrl(monthStart), H))
    if (c) console.log(`  ③ since=月起点              : $${c.cost.toFixed(2)} / ${c.requests} 次（${c.rows} 行）`)
  }

  console.log('\n══ cost-by-day 按天桶（趋势数据源）══')
  const daily = await getJson('cost-by-day 30d', `${ORIGIN}/api/usage/cost-by-day?range=30d&bucket=day`, H)
  if (Array.isArray(daily)) {
    let allCost = 0, allReq = 0, inMonthCost = 0, inMonthReq = 0, firstT = '', lastT = ''
    for (const b of daily) {
      const cost = Number(b.totalCostMicroCents || 0) / SCALE
      const req = Number(b.totalRequests || 0)
      allCost += cost; allReq += req
      if (!firstT) firstT = b.date
      lastT = b.date
      if (monthStart && Date.parse(b.date) >= Date.parse(monthStart)) { inMonthCost += cost; inMonthReq += req }
    }
    console.log(`  全量 ${daily.length} 桶（${firstT} … ${lastT}）: $${allCost.toFixed(2)} / ${allReq} 次`)
    if (monthStart) console.log(`  裁到月起点后              : $${inMonthCost.toFixed(2)} / ${inMonthReq} 次`)
  }

  console.log('\n══ 订阅周期 / 历届周期可行性 ══')
  console.log('  go/status 顶层 keys:', status ? Object.keys(status).join(', ') : '(无)')
  console.log('  access keys:', access ? Object.keys(access).join(', ') : '(无)')
  for (const range of ['30d', '60d', '90d', '180d']) {
    const r = await getJson(`cost-by-day ${range}`, `${ORIGIN}/api/usage/cost-by-day?range=${range}&bucket=day`, H)
    if (Array.isArray(r)) {
      console.log(`  cost-by-day range=${range}: ${r.length} 桶` +
        (r.length ? `，${r[0].date} … ${r[r.length - 1].date}` : ''))
    }
  }

  console.log('\n判读：③≈① ⇒ since 可用，可让明细按周期取数；③≈② ⇒ since 仍被钳制到 ~48h，只能换口径或标注。')
  app.quit()
}).catch((e) => { console.error(e); app.quit() })
