#!/usr/bin/env node
// Convierte `import { Canvas, … } from '@napi-rs/canvas'` (estático) en carga suave:
//   import { canvasOrStub } from '#lib/media/canvasLoader.js'
//   const { Canvas, … } = await canvasOrStub()
// Así el plugin carga aunque no exista el binario de canvas (Termux 32 bits) y solo falla
// al dibujar, con CapabilityError. Idempotente. Uso: node scripts/migrate-canvas-imports.mjs [carpeta=plugins] [--dry]
import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const dir = args.find(a => !a.startsWith('--')) || 'plugins'
const RE = /^import\s*\{([^}]*)\}\s*from\s*['"]@napi-rs\/canvas['"]\s*;?\s*$/

const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(d, e.name)) : /\.js$/.test(e.name) ? [path.join(d, e.name)] : [])

const lastImportEnd = lines => {
    let end = -1
    for (let i = 0; i < lines.length; i++) {
        if (!/^import[\s{*]/.test(lines[i])) continue
        let j = i
        while (j < lines.length && !/from\s*['"][^'"]+['"]|^import\s*['"]/.test(lines[j])) j++
        end = j; i = j
    }
    return end
}

let changed = 0
for (const file of walk(dir)) {
    const src = fs.readFileSync(file, 'utf8')
    const eol = src.includes('\r\n') ? '\r\n' : '\n'
    const lines = src.split(/\r?\n/)
    const idx = lines.findIndex(l => RE.test(l))
    if (idx === -1) continue
    const names = lines[idx].match(RE)[1].trim().replace(/\s+/g, ' ')
    const hasLoader = lines.some(l => l.includes("canvasOrStub } from '#lib/media/canvasLoader.js'"))
    lines.splice(idx, 1, ...(hasLoader ? [] : ["import { canvasOrStub } from '#lib/media/canvasLoader.js'"]))
    const at = lastImportEnd(lines)
    lines.splice(at + 1, 0, `const { ${names} } = await canvasOrStub()`)
    changed++
    console.log(`${dry ? '[dry] ' : ''}${file}: { ${names} }`)
    if (!dry) fs.writeFileSync(file, lines.join(eol))
}
console.log(`${changed} archivo(s) ${dry ? 'por migrar' : 'migrados'}`)
