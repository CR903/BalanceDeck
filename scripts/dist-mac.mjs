// macOS 构建入口：签名 + 公证的凭据探测（electron-builder 的包装）
// 用法：npm run dist:mac [-- 透传给 electron-builder 的额外参数]
//
// 设计前提是**缺任何凭据都照常出包**，不能让构建失败：
//   · 无 Developer ID Application 证书 → 不签名，仍产出 dmg/zip（与历史行为一致）；
//   · 无公证凭据 → 不加 notarize，跳过公证。
// 两者只影响「能不能分发到别的 Mac」，不影响本机运行 —— 所以缺就跳过 + 打印
// 还差什么，而不是 forceCodeSigning 把构建卡死。
//
// 公证凭据二选一（与 electron-builder 内置 notarization 的读取口径一致）：
//   A. APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID
//   B. APPLE_KEY_ID + APPLE_KEY_ISSUER_ID + APPLE_KEY_PATH（App Store Connect API .p8）

import { spawnSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** 本机是否装了可用于分发的证书（Developer ID Application，不是 Apple Development） */
function hasDeveloperIdCert() {
  const r = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
  if (r.status !== 0) return false
  return /Developer ID Application:/i.test(r.stdout ?? '')
}

/** 公证凭据：返回齐了的那组的键名，缺哪个也一并列出来 */
function notaryCreds() {
  const password = ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID']
  const apiKey = ['APPLE_KEY_ID', 'APPLE_KEY_ISSUER_ID', 'APPLE_KEY_PATH']
  const missing = (keys) => keys.filter((k) => !process.env[k])
  for (const [kind, keys] of [
    ['password', password],
    ['apikey', apiKey]
  ]) {
    const miss = missing(keys)
    if (miss.length === 0) return { mode: kind, missing: [] }
    if (miss.length < keys.length) return { mode: null, missing: miss }
  }
  // 两组一组都没开始配：默认报 A 组的缺口（对人更友好，A 是常见路径）
  return { mode: null, missing: missing(password) }
}

/**
 * 本地已解包的 Electron 目录（electron 包 postinstall 的产物）。
 *
 * electron-builder 默认会按平台/架构重新下载 Electron zip；网络慢时就是那条
 * `Timeout awaiting 'request' for 600000ms`。本地 dist 与 electron 版本一致时
 * 直接交给它的 `electronDist`，整次下载都省掉。
 *
 * 版本必须逐字相等：旧 dist 冒充新 electron 会让产物与 package.json 不符。
 */
function localElectronDist() {
  const pkgPath = join(projectRoot, 'node_modules', 'electron', 'package.json')
  const distDir = join(projectRoot, 'node_modules', 'electron', 'dist')
  if (!existsSync(pkgPath) || !existsSync(join(distDir, 'Electron.app'))) return null
  try {
    const version = JSON.parse(readFileSync(pkgPath, 'utf8')).version
    const distVersion = existsSync(join(distDir, 'version'))
      ? readFileSync(join(distDir, 'version'), 'utf8').trim()
      : ''
    return version && distVersion === version ? distDir : null
  } catch {
    return null
  }
}

const certified = hasDeveloperIdCert()
const notary = notaryCreds()

const rawArgs = process.argv.slice(2)
const explicitDist = rawArgs.some((a) => a.startsWith('--config.electronDist'))
// 本机 dist 只覆盖「当前主机平台与架构」：交叉构建（--arm64 / --universal）必须下载。
const targetArch = rawArgs.includes('--arm64') ? 'arm64' : rawArgs.includes('--x64') ? 'x64' : process.arch
const archMatches = targetArch === process.arch && !rawArgs.includes('--universal')
const localDist = !explicitDist && archMatches ? localElectronDist() : null
const args = ['--mac', ...rawArgs]
if (localDist) {
  // spawn(..., { shell: true }) 下带空格的路径必须自己加引号
  const distArg = `--config.electronDist=${localDist}`
  args.push(/\s/.test(distArg) ? `"${distArg}"` : distArg)
}

console.log('── dist-mac 环境检查 ──────────────────────────────')
if (localDist) {
  console.log('Electron：使用本地 node_modules/electron/dist（跳过下载）')
} else if (explicitDist) {
  console.log('Electron：使用命令行指定的 electronDist')
} else if (!archMatches) {
  console.log(`Electron：目标架构 ${targetArch} 与本机 ${process.arch} 不同 → 将下载对应发行包`)
} else {
  console.log('Electron：本地无匹配的解包产物 → 将从网络下载')
  console.log('          慢/超时可设 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/')
}
if (certified) {
  console.log('签名：发现 Developer ID Application 证书 → 将自动签名')
} else {
  console.log('签名：未发现 Developer ID Application 证书 → 跳过签名（本机可用，分发会被 Gatekeeper 拦）')
  console.log('       申请入口：developer.apple.com → Certificates → Developer ID Application')
}
if (notary.mode) {
  args.push('--mac.notarize=true')
  console.log(`公证：凭据齐全（${notary.mode}）→ 将提交 Apple 公证`)
} else {
  console.log(`公证：跳过，还缺 ${notary.missing.join('、')}`)
  console.log('       （A 组 APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID；B 组 APPLE_KEY_ID + APPLE_KEY_ISSUER_ID + APPLE_KEY_PATH）')
}
console.log('──────────────────────────────────────────────────')

const child = spawn('electron-builder', args, { stdio: 'inherit', shell: true })
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code ?? 0)))
