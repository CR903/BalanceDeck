// 探测 usage-export 能否用现有 session cookie 直接调（无需 API Key）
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
  const H = { Cookie: cookie, Accept: 'text/csv', 'x-org-id': WID }
  for (const p of ['/api/v2/usage/export?range=30d', '/api/v2/usage/export?range=90d', '/api/usage/export?range=30d']) {
    try {
      const r = await fetch(base + p, { headers: H, signal: AbortSignal.timeout(20000) })
      const t = await r.text()
      console.log(`\n=== ${p}: HTTP ${r.status} CT=${r.headers.get('content-type')} ===`)
      console.log(t.split('\n').slice(0,6).join('\n').slice(0, 600))
    } catch(e) { console.log(`${p}: ERR ${e.message}`) }
  }
  app.quit()
}).catch(e=>{console.error(e);app.quit()})
