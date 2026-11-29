// 探测 /console/<wid>/activity/logs 页面：它调什么接口、返回什么结构。
// 用授权分区实时 cookie + 真实窗口水合（SPA，fetch HTML 拿不到数据）。
// 用法：npx electron scripts/probe-activity-logs.js
const { app, session, BrowserWindow } = require('electron')
const fs = require('fs')
const { join } = require('path')

app.setName('balancedeck')
app.setPath('userData', join(app.getPath ? app.getPath('userData') : process.env.HOME + '/Library/Application Support/balancedeck', ''))
// 明确 userData，避免 setName 后漂移
app.setPath('userData', join(process.env.HOME, 'Library', 'Application Support', 'balancedeck'))

const WID = 'wrk_01M0EKFCF6ZGY3D9GP3C0Q04ES'
const URL = `https://opencode.ai/console/${WID}/activity/logs`

app.whenReady().then(async () => {
  const ses = session.fromPartition('persist:opencode-auth')
  const cookies = await ses.cookies.get({ domain: 'opencode.ai' })
  const rel = cookies.filter((c) => (c.domain || '').replace(/^\./, '') === 'opencode.ai' && c.name && c.value)
  const cookie = rel.map((c) => `${c.name}=${c.value}`).join('; ')
  console.log('cookie:', cookie ? `有效(${cookie.length})` : '无')
  if (!cookie) { app.quit(); return }

  const apiCalls = []
  ses.webRequest.onCompleted((details) => {
    if (details.url.includes('/api/') && details.method === 'GET' && details.statusCode === 200) {
      apiCalls.push(details.url)
    }
  })

  const win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    webPreferences: { partition: 'persist:opencode-auth', offscreen: true }
  })
  await new Promise((r) => {
    const t = setTimeout(r, 30000)
    win.webContents.once('did-finish-load', () => { clearTimeout(t); r() })
    win.loadURL(URL)
  })
  await new Promise((r) => setTimeout(r, 6000))

  const text = await win.webContents.executeJavaScript('document.body.innerText.slice(0, 3000)', true)
  console.log('\n=== 页面文本（前 3000 字）===')
  console.log(text)

  console.log('\n=== 捕获的 API 调用 ===')
  for (const u of [...new Set(apiCalls)].slice(0, 60)) console.log(' ', u.replace('https://opencode.ai', ''))

  // 直接调几个候选 endpoints
  const H = { Cookie: cookie, Accept: 'application/json', 'x-org-id': WID }
  const cands = [
    `/console/api/activity/logs?limit=5`,
    `/console/api/activity?limit=5`,
    `/console/api/usage/logs?range=30d&pageSize=5`,
    `/console/api/usage/events?range=30d&pageSize=5`
  ]
  console.log('\n=== 候选端点 ===')
  for (const p of cands) {
    try {
      const r = await fetch('https://opencode.ai' + p, { headers: H, signal: AbortSignal.timeout(12000) })
      const t = await r.text()
      let shape = ''
      try {
        const j = JSON.parse(t)
        const first = Array.isArray(j) ? j[0] : (j.items || j.logs || j.events ? (j.items || j.logs || j.events)[0] : j)
        shape = first ? Object.keys(first).join(',') : JSON.stringify(j).slice(0, 120)
      } catch { shape = t.slice(0, 100) }
      console.log(`  ${r.status} ${p}\n     keys: ${shape}`)
    } catch (e) { console.log(`  ERR ${p} ${e.message}`) }
  }
  win.destroy()
  app.quit()
}).catch((e) => { console.error(e); app.quit() })
