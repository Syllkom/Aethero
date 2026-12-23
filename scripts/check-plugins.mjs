#!/usr/bin/env node
// Importa cada *.plugin.js y *.scraper.js y muestra cuáles fallan al cargar (import roto, sintaxis).
// Uso: node scripts/check-plugins.mjs [carpeta ...]   (por defecto: plugins y src/library/scrapers)
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const dirs = process.argv.slice(2).length ? process.argv.slice(2) : ['plugins', 'src/library/scrapers']
const walk = d => !fs.existsSync(d) ? [] : fs.readdirSync(d, { withFileTypes: true }).flatMap(e =>
    e.isDirectory() ? walk(path.join(d, e.name)) : /\.(plugin|scraper)\.js$/.test(e.name) ? [path.join(d, e.name)] : [])

let ok = 0
const fallos = []
for (const file of dirs.flatMap(walk)) {
    try { await import(pathToFileURL(path.resolve(file))); ok++ } catch (e) { fallos.push(`${file}: ${String(e.message).split('\n')[0]}`) }
}
console.log(`${ok} cargan bien, ${fallos.length} fallan`)
fallos.forEach(f => console.log(' ✗', f))
process.exit(fallos.length ? 1 : 0)
