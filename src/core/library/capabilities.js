// ./core/library/capabilities.js
// Dependencias opcionales (canvas, ffmpeg…): se consultan al usarlas y se cachean, para que
// su ausencia no impida arrancar y el error diga qué falta.
//
//   await has('canvas')                      → boolean
//   const { Canvas } = await need('canvas')  → módulo, o lanza CapabilityError
//   await missing(['canvas', 'ffmpeg'])      → ['canvas']
//
// Un plugin puede declarar `requires: ['canvas']` (ver func.plugins.handler.js).

import { execFile } from 'node:child_process'

export class CapabilityError extends Error {
    constructor(name, hint = '') {
        super(`Falta la capacidad "${name}"${hint ? `: ${hint}` : ''}`)
        this.name = 'CapabilityError'
        this.code = 'CAPABILITY_MISSING'
        this.capability = name
        this.hint = hint
    }
}

const definitions = new Map()
const cache = new Map()

/**
 * @param {string} name
 * @param {() => Promise<any>} probe  Devuelve el valor (módulo, ruta…) o lanza si no está disponible.
 * @param {{ hint?: string, describe?: (value:any) => string }} [opts]
 */
export function defineCapability(name, probe, { hint = '', describe } = {}) {
    if (!name || typeof probe !== 'function') throw new TypeError('defineCapability(name, probe)')
    definitions.set(name, { probe, hint, describe })
    cache.delete(name)
}

const resolve = (name) => {
    if (cache.has(name)) return cache.get(name)
    const def = definitions.get(name)
    if (!def) return Promise.reject(new CapabilityError(name, 'capacidad desconocida'))

    const p = Promise.resolve()
        .then(() => def.probe())
        .then(
            (value) => ({ ok: true, value, detail: def.describe ? def.describe(value) : '' }),
            (error) => ({ ok: false, error, detail: String(error?.message || error).split('\n')[0] })
        )
    cache.set(name, p)
    return p
}

export async function has(name) {
    if (!definitions.has(name)) return false
    return (await resolve(name)).ok
}

export async function need(name) {
    const r = await resolve(name).catch(() => null)
    if (!r) throw new CapabilityError(name, 'capacidad desconocida')
    if (!r.ok) {
        const err = new CapabilityError(name, definitions.get(name)?.hint)
        err.cause = r.error
        throw err
    }
    return r.value
}

export async function missing(names = []) {
    const out = []
    for (const n of names) if (!(await has(n))) out.push(n)
    return out
}

export async function report() {
    const out = {}
    for (const name of definitions.keys()) {
        const r = await resolve(name)
        out[name] = { ok: r.ok, detail: r.detail }
    }
    return out
}

/** Una línea para el log de arranque: `canvas ✓  ffmpeg ✓  …` */
export async function summary() {
    const r = await report()
    return Object.entries(r).map(([n, v]) => `${n} ${v.ok ? '✓' : '✗'}`).join('  ')
}

export function registerDefaultCapabilities() {
    defineCapability('canvas', () => import('@napi-rs/canvas'), {
        hint: 'instala @napi-rs/canvas (no tiene binario para Android de 32 bits)'
    })

    defineCapability('ffmpeg', async () => {
        const { getFFmpegPath } = await import('../../library/media/ffmpegResolver.js')
        const bin = getFFmpegPath()
        const version = await new Promise((res, rej) =>
            execFile(bin, ['-version'], { timeout: 8000 }, (e, out) => e ? rej(e) : res(String(out).split('\n')[0])))
        return { bin, version }
    }, {
        hint: 'instala ffmpeg (en Termux: pkg install ffmpeg)',
        describe: (v) => v.version
    })
}

registerDefaultCapabilities()
