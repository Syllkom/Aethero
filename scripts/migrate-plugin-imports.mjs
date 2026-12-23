#!/usr/bin/env node
// scripts/migrate-plugin-imports.mjs
//
// Migra los plugins (y scrapers) a la estructura con `src/`.
//
//   Antes:  import { x } from '../../core/library/safeUrl.js'
//           import { y } from '../../library/media/mediaConverter.js'
//   Ahora:  import { x } from '#core/library/safeUrl.js'
//           import { y } from '#lib/media/mediaConverter.js'
//
// Los alias `#core/*`, `#lib/*` y `#handlers/*` están definidos en `package.json` ("imports")
// y siguen valiendo aunque el framework vuelva a reorganizar carpetas.
//
// Uso:
//   node scripts/migrate-plugin-imports.mjs            # reescribe plugins/ y src/library/scrapers/
//   node scripts/migrate-plugin-imports.mjs --dry      # solo muestra qué cambiaría
//   node scripts/migrate-plugin-imports.mjs ruta1 ruta2

import fs from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const dry = args.includes('--dry')
const targets = args.filter(a => !a.startsWith('--'))
const roots = (targets.length ? targets : ['plugins', 'src/library/scrapers']).map(p => path.resolve(p))

const ALIAS = { core: '#core', library: '#lib', handlers: '#handlers' }

// from '…' | import('…') | import '…' | require('…')
const SPEC = /((?:from|import|require)\s*\(?\s*)(['"])((?:\.\.\/)+)(core|library|handlers)\/([^'"]+)\2/g

function* walk(dir) {
    if (!fs.existsSync(dir)) return
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name)
        if (e.isDirectory()) { if (e.name !== 'node_modules') yield* walk(full) }
        else if (/\.(m?js|cjs)$/.test(e.name)) yield full
    }
}

let files = 0, changed = 0, specs = 0
for (const root of roots) {
    for (const file of walk(root)) {
        files++
        const src = fs.readFileSync(file, 'utf8')
        let n = 0
        const out = src.replace(SPEC, (_, pre, q, _ups, dir, rest) => { n++; return `${pre}${q}${ALIAS[dir]}/${rest}${q}` })
        if (!n) continue
        changed++; specs += n
        console.log(`${dry ? '[dry] ' : ''}${path.relative(process.cwd(), file)}  (${n})`)
        if (!dry) fs.writeFileSync(file, out)
    }
}
console.log(`\n${files} archivos revisados, ${changed} ${dry ? 'cambiarían' : 'modificados'}, ${specs} imports ${dry ? 'por reescribir' : 'reescritos'}.`)
