#!/usr/bin/env node
// Añade a package.json los alias de importación (#core/*, #lib/*, #handlers/*) si faltan.
// Solo toca la clave "imports"; el resto del archivo queda igual. Idempotente.
import fs from 'node:fs'

const file = 'package.json'
const raw = fs.readFileSync(file, 'utf8')
const pkg = JSON.parse(raw)
const aliases = { '#core/*': './src/core/*', '#lib/*': './src/library/*', '#handlers/*': './src/handlers/*' }

if (JSON.stringify(pkg.imports) === JSON.stringify(aliases)) {
    console.log('package.json: alias ya presentes')
    process.exit(0)
}
const out = {}
for (const k of Object.keys(pkg)) {
    if (k === 'imports') continue
    out[k] = pkg[k]
    if (k === 'main') out.imports = aliases
}
if (!out.imports) out.imports = aliases
const eol = raw.includes('\r\n') ? '\r\n' : '\n'
fs.writeFileSync(file, JSON.stringify(out, null, 2).replace(/\n/g, eol) + (raw.endsWith('\n') ? eol : ''))
console.log('package.json: alias añadidos')
