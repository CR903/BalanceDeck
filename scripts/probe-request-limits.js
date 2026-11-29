// 探测 request-logs 的 limit 上限 + 是否有聚合端点
const { app, session } = require('electron')
const { join } = require('path')
app.setName('balancedeck')
app.setPath('userData', join(process.env.HOME, 'Library', 'Application Support', 'balancedeck'))
const WID = 'wrk_01M0EKFCF6ZGY3D9GP3C0Q04ES'
const base = 'https://opencode.ai/console'
app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:opencode-auth')
  const cookies = await ses.cookies.get({ domain: 'opencode.ai' })
  const cookie = cookies.filter(c => (c.domain||'').replace(/^\./,'')==='opencode.ai' && c.value).map(c=>`${c.name}=${c.value}`).join('; ')
  const H = { Cookie: cookie, Accept: 'application/json', 'x-org-id': WID }
  const since = Date.parse('2026-11-21T01:25:47Z'), until = Date.now()
  for (const lim of [100, 500, 1000, 5000]) {
    const u = `${base}/api/request-logs?since=${since}&until=${until}&category=inference&limit=${lim}`
    try {
      const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(30000) })
      const j = await r.json()
      console.log(`limit=${lim}: HTTP ${r.status}, 返回 ${(j.items||[]).length} 条, nextCursor=${!!j.nextCursor}`)
    } catch(e) { console.log(`limit=${lim}: ERR ${e.message}`) }
  }
  app.quit()
}).catch(e=>{console.error(e);app.quit()})
