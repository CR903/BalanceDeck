// 探测 /console/api/request-logs：字段结构 + since/until 是否能精确裁到订阅周期。
// 用法：npx electron scripts/probe-request-logs.js
const { app, session } = require('electron')
const { join } = require('path')
app.setName('balancedeck')
app.setPath('userData', join(process.env.HOME, 'Library', 'Application Support', 'balancedeck'))

const WID = 'wrk_01M0EKFCF6ZGY3D9GP3C0Q04ES'
const base = 'https://opencode.ai/console'

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:opencode-auth')
  const cookies = await ses.cookies.get({ domain: 'opencode.ai' })
  const cookie = cookies.filter((c) => (c.domain || '').replace(/^\./, '') === 'opencode.ai' && c.value)
    .map((c) => `${c.name}=${c.value}`).join('; ')
  if (!cookie) { console.log('NO_COOKIE'); app.quit(); return }
  const H = { Cookie: cookie, Accept: 'application/json', 'x-org-id': WID }

  // 订阅周期起点（实测 go/status）
  const periodStart = Date.parse('2026-11-21T01:25:47Z')
  const now = Date.now()
  const Q = [
    { label: '近30天', since: now - 30 * 86400e3, until: now },
    { label: '本订阅周期(11-21起)', since: periodStart, until: now },
    { label: '近2天(对照)', since: now - 2 * 86400e3, until: now }
  ]
  for (const q of Q) {
    const url = `${base}/api/request-logs?since=${q.since}&until=${q.until}&category=inference&limit=3`
    try {
      const r = await fetch(url, { headers: H, signal: AbortSignal.timeout(15000) })
      const t = await r.text()
      console.log(`\n=== ${q.label}: HTTP ${r.status} ===`)
      let j
      try { j = JSON.parse(t) } catch { console.log(t.slice(0, 300)); continue }
      const arr = Array.isArray(j) ? j : (j.items || j.data || j.logs || [])
      console.log(`  条数(本页)=${arr.length} top keys=${Object.keys(j).join(',')}`)
      if (arr[0]) console.log(`  首条字段: ${Object.keys(arr[0]).join(',')}`)
      if (arr[0]) console.log(`  首条样例: ${JSON.stringify(arr[0]).slice(0, 500)}`)
    } catch (e) { console.log(`  ERR ${e.message}`) }
  }
  app.quit()
}).catch((e) => { console.error(e); app.quit() })
