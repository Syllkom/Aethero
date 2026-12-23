// ./src/library/media/ffmpegPool.js
//
// Limita cuántos procesos de ffmpeg corren a la vez. En un teléfono, varias conversiones
// simultáneas pueden agotar la memoria; aquí esperan su turno.
//
// Concurrencia: `global.config.ffmpegConcurrency`, o 1 en Termux y 2 en el resto.
// Uso: `await withFFmpeg(() => new Promise(…lanza ffmpeg…))`.
// Importante: crea el proceso (y su timeout) DENTRO de la función, no antes, para que el
// tiempo de espera cuente desde que empieza de verdad.

import { createLimiter } from '../../core/library/queue.js'

let limiter = null

const defaultConcurrency = () => (process.env.PREFIX || '').includes('com.termux') ? 1 : 2

export const withFFmpeg = (task) => {
    limiter ??= createLimiter(Number(global.config?.ffmpegConcurrency) || defaultConcurrency())
    return limiter.run(task)
}

export const ffmpegStats = () => limiter?.stats() ?? { running: 0, pending: 0, keys: 0 }
