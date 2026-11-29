// 探测 request-logs 分页总量：订阅周期内到底多少条、几页能拉完、耗时。
const { app, session } = require('electron')
const { join } = require('path')
app.setName('balancedeck')
app.setPath('userData', join(process.env.HOME, 'Library', 'Application Support', 'balancedeck'))
const WID = 'wrk_01M0EKFCF6ZGY3D9GP3C0Q04ES'
const base = 'https://opencode.ai/console'
const H = { Accept: 'application/json', 'x-org-id': WID }

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:opencode-auth')
  const cookies = await ses.cookies.get({ domain: 'opencode.ai' })
  const cookie = cookies.filter((c) => (c.domain || '').replace(/^\./, '') === 'opencode.ai' && c.value)
    .map((c) => `${c.name}=${c.value}`).join('; ')
  H.Cookie = cookie
  const periodStart = Date.parse('2026-11-21T01:25:47Z')
  const now = Date.now()
  let cursor = null, pages = 0, total = 0, models = new Set(), t0 = Date.now()
  while (pages < 40) {
    const p = new URLSearchParams({ since: String(periodStart), until: String(now), category: 'inference', limit: '100' })
    if (cursor) p.set('cursor', cursor)
    const r = await fetch(`${base}/api/request-logs?${p}`, { headers: H, signal: AbortSignal.timeout(20000) })
    if (r.status !== 200) { console.log('HTTP', r.status, (await r.text()).slice(0,100)); break }
    const j = await r.json()
    const items = j.items || []
    total += items.length
    for (const it of items) models.add(it.model || it.requestedModel)
    cursor = j.nextCursor || null
    pages++
    if (!cursor || items.length === 0) break
  }
  console.log(`订阅周期(11-21起): ${pages} 页 / ${total} 条 / ${models.size} 个模型 / 耗时 ${Date.now()-t0}ms`)
  console.log('模型:', [...models].slice(0,20).join(', '))
  app.quit()
}).catch((e) => { console.error(e); app.quit() })
