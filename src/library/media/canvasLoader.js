// ./library/media/canvasLoader.js
//
// Carga perezosa de @napi-rs/canvas: donde no hay binario (Termux de 32 bits) un import
// estático tumbaría el arranque; así solo falla quien dibuja, con CapabilityError.
import { need, has, CapabilityError } from '../../core/library/capabilities.js'

/** @returns {Promise<{ Canvas: any, loadImage: Function }>} */
export const loadCanvas = () => need('canvas')
export const hasCanvas = () => has('canvas')

const MISSING_HINT = 'instala @napi-rs/canvas (no tiene binario para Android de 32 bits)'

const missingError = () => new CapabilityError('canvas', MISSING_HINT)

/** Objeto con la forma de `@napi-rs/canvas`, pero cuyo uso lanza CapabilityError. */
export const createCanvasStub = () => {
    // Constructible (algunos plugins crean `new Path2D(...)` al cargar); inerte: nunca se dibuja con él.
    class Path2D { constructor(d) { this.d = d } }
    // `new Canvas()` / `Canvas()` fallan al usarse, no al cargar el plugin.
    function Canvas() { throw missingError() }
    const loadImage = async () => { throw missingError() }
    const createCanvas = () => { throw missingError() }
    const GlobalFonts = new Proxy({}, {
        get: (_, key) => (key === 'then' || typeof key === 'symbol') ? undefined : () => { throw missingError() }
    })
    const known = { Canvas, Path2D, loadImage, createCanvas, GlobalFonts }
    return new Proxy(known, {
        get: (t, key) => {
            if (key === 'then' || typeof key === 'symbol') return undefined // no debe parecer una promesa
            if (key in t) return t[key]
            return () => { throw missingError() }
        }
    })
}

/**
 * Para plugins con `import` estático de canvas. Devuelve el módulo real si existe, o el stub.
 *   const { Canvas, loadImage, GlobalFonts, Path2D } = await canvasOrStub()
 * El plugin carga siempre; si dibuja sin canvas, lanza CapabilityError (CAPABILITY_MISSING).
 */
export const canvasOrStub = async () => {
    try { return await need('canvas') } catch { return createCanvasStub() }
}
