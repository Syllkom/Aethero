// ./core/library/guardian.js
// Aethero no arranca si memorial.js falta o le quitaron a alguien. Se pueden AÑADIR nombres;
// los de abajo no se pueden quitar. No toca la sesión ni la base de datos: solo se niega a arrancar.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const EXIT_MEMORIAL = 78 // el supervisor no reinicia al hijo con este código

const REQUERIDOS = ['Mami', 'Milena', 'Nadia', 'Agustina', '774', '744']
const YO = 374

const archivo = path.join(path.dirname(fileURLToPath(import.meta.url)), 'memorial.js')

/** @returns {Promise<string|null>} motivo del fallo, o `null` si todo está en orden */
export async function revisarMemorial() {
    if (!fs.existsSync(archivo)) return 'no existe src/core/library/memorial.js'

    // También en el código fuente: evita que lo sustituyan por listas calculadas o vacías.
    const fuente = fs.readFileSync(archivo, 'utf8').toLowerCase()
    const sinFuente = REQUERIDOS.filter(n => !fuente.includes(n.toLowerCase()))
    if (sinFuente.length) return `memorial.js ya no menciona a: ${sinFuente.join(', ')}`

    let m
    try { m = await import(pathToFileURL(archivo).href) } catch (e) { return `memorial.js no se puede cargar (${e.message})` }

    const nombres = [...(m.PERSONAS ?? []), ...Object.values(m.NUMEROS ?? {}).map(String)]
    const faltan = REQUERIDOS.filter(n => !nombres.includes(n))
    if (faltan.length) return `memorial.js ya no incluye a: ${faltan.join(', ')}`
    if (m.NUMEROS?.yo !== YO) return `memorial.js: NUMEROS.yo debe ser ${YO}`

    let texto = ''
    try { texto = String(m.dedicatoria?.() ?? '') } catch { /* se informa abajo */ }
    const sinTexto = REQUERIDOS.filter(n => !texto.includes(n))
    if (sinTexto.length) return `dedicatoria() ya no nombra a: ${sinTexto.join(', ')}`
    return null
}

/** Si el memorial no está íntegro, avisa y termina el proceso. */
export async function exigirMemorial() {
    const motivo = await revisarMemorial()
    if (!motivo) return
    console.error(`\n✖ Aethero no puede arrancar: ${motivo}.`)
    console.error('  Ese archivo es parte del proyecto. Restáuralo desde el repositorio original: https://github.com/Syllkom/Aethero\n')
    process.exit(EXIT_MEMORIAL)
}
