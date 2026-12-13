// scripts/patch-baileys.mjs
// Permite vincular como dispositivo Android (QR y codigo de 8 digitos) con Baileys 7.x.
// Uso: browser = ['Android', 'Chrome', '14.0.0']
//   - browser[0] === 'Android'  -> plataforma Android / ANDROID_PHONE
//   - browser[1] ('Chrome')     -> identificador valido para el emparejamiento por codigo
// Idempotente: se puede ejecutar varias veces. Si Baileys cambia y no encuentra los
// fragmentos esperados, avisa y NO modifica nada.
import fs from 'fs'
import path from 'path'
import { createRequire } from 'module'

const MARK = '/* aethero-android-patch */'
const require = createRequire(import.meta.url)

function findBaileysRoots() {
    const roots = new Set()
    const tryResolve = (from) => {
        try {
            const pkg = createRequire(from).resolve('@whiskeysockets/baileys/package.json')
            roots.add(path.dirname(pkg))
        } catch {}
    }
    tryResolve(path.join(process.cwd(), 'package.json'))
    try { tryResolve(require.resolve('baileys-ipc/package.json')) } catch {}
    return [...roots]
}

const EDITS = [
    {
        // 1) userAgent.platform
        from: "platform: config.browser[1].toLocaleLowerCase().includes('android')",
        to: `platform: ${MARK} isAndroidBrowser(config.browser)`
    },
    {
        // 2) payload.webInfo solo para no-Android
        from: "if (!config.browser[1].toLocaleLowerCase().includes('android')) {",
        to: `if (!isAndroidBrowser(config.browser)) { ${MARK}`
    },
    {
        // 3) DeviceProps.platformType
        from: 'platformType: getPlatformType(config.browser[1]),',
        to: `platformType: getPlatformType(config.browser[1], config.browser),`
    },
    {
        from: 'const getPlatformType = (platform) => {\n    const platformType = platform.toUpperCase();\n    if (platformType === \'ANDROID\') {',
        to: `const isAndroidBrowser = (browser) => browser[0] === 'Android' || String(browser[1]).toLowerCase().includes('android');\nconst getPlatformType = (platform, browser = []) => {\n    const platformType = platform.toUpperCase();\n    if (platformType === 'ANDROID' || browser[0] === 'Android') {`
    }
]

export function patchBaileys(root, { dryRun = false } = {}) {
    const file = path.join(root, 'lib', 'Utils', 'validate-connection.js')
    if (!fs.existsSync(file)) return { root, status: 'missing-file' }
    let src = fs.readFileSync(file, 'utf8')
    if (src.includes(MARK) || src.includes('isAndroidBrowser')) return { root, status: 'already-patched' }
    for (const e of EDITS) {
        if (src.split(e.from).length !== 2) return { root, status: 'pattern-not-found', pattern: e.from.slice(0, 60) }
    }
    for (const e of EDITS) src = src.replace(e.from, () => e.to)
    if (!dryRun) {
        fs.copyFileSync(file, file + '.orig')
        fs.writeFileSync(file, src)
    }
    return { root, status: 'patched' }
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('patch-baileys.mjs')) {
    const roots = findBaileysRoots()
    if (!roots.length) console.log('[patch-baileys] Baileys no encontrado, nada que hacer.')
    for (const r of roots) {
        const res = patchBaileys(r)
        const ver = (() => { try { return JSON.parse(fs.readFileSync(path.join(r, 'package.json'), 'utf8')).version } catch { return '?' } })()
        console.log(`[patch-baileys] ${ver} @ ${r}: ${res.status}${res.pattern ? ` (${res.pattern})` : ''}`)
        if (res.status === 'pattern-not-found') console.log('[patch-baileys] Esta version de Baileys cambio; no se modifico nada.')
    }
}
