// ./src/core/library/queue.js
//
// Cola de tareas con claves.
//
//   const q = new KeyedQueue({ concurrency: 1, globalConcurrency: 10, minIntervalMs: 0 })
//   await q.run('51999@s.whatsapp.net', () => enviar())
//
//  - `concurrency`        tareas simultáneas por clave (por defecto 1 = en orden).
//  - `globalConcurrency`  tareas simultáneas entre TODAS las claves (por defecto sin límite).
//  - `minIntervalMs`      separación mínima entre INICIOS de tareas de una misma clave.
//
// Garantías: dentro de una clave las tareas empiezan en orden de llegada; entre claves
// se reparte por turnos (una clave con mucha cola no deja sin turno a las demás);
// el resultado o el error de cada tarea llega a quien la pidió; un error no frena la cola.
//
// `createLimiter(n)` es el caso de una sola clave: limita a `n` tareas a la vez.

export class KeyedQueue {
    constructor({ concurrency = 1, globalConcurrency = Infinity, minIntervalMs = 0 } = {}) {
        this.concurrency = Math.max(1, concurrency)
        this.globalConcurrency = Math.max(1, globalConcurrency)
        this.minIntervalMs = Math.max(0, minIntervalMs)
        this.keys = new Map()        // key -> { pending: [], running: 0, lastStart: 0, timer: null }
        this.running = 0
        this.timer = null
    }

    run(key, task) {
        if (typeof task !== 'function') return Promise.reject(new TypeError('KeyedQueue.run(key, task): task debe ser una función'))
        return new Promise((resolve, reject) => {
            let state = this.keys.get(key)
            if (!state) {
                state = { pending: [], running: 0, lastStart: 0 }
                this.keys.set(key, state)
            }
            state.pending.push({ task, resolve, reject })
            this.#pump()
        })
    }

    stats() {
        let pending = 0
        for (const s of this.keys.values()) pending += s.pending.length
        return { running: this.running, pending, keys: this.keys.size }
    }

    #pump() {
        if (this.pumping) return
        this.pumping = true
        try {
            let waitMs = Infinity
            let started = true

            while (started && this.running < this.globalConcurrency) {
                started = false
                for (const [key, state] of this.keys) {
                    if (this.running >= this.globalConcurrency) break
                    if (!state.pending.length) continue
                    if (state.running >= this.concurrency) continue

                    const since = Date.now() - state.lastStart
                    if (this.minIntervalMs && state.lastStart && since < this.minIntervalMs) {
                        waitMs = Math.min(waitMs, this.minIntervalMs - since)
                        continue
                    }

                    this.#start(key, state)
                    started = true
                    // Reparto por turnos: la clave que acaba de arrancar pasa al final.
                    this.keys.delete(key); this.keys.set(key, state)
                    break
                }
            }

            if (waitMs !== Infinity && !this.timer) {
                this.timer = setTimeout(() => { this.timer = null; this.#pump() }, waitMs)
            }
        } finally {
            this.pumping = false
        }
    }

    #start(key, state) {
        const job = state.pending.shift()
        state.running++
        state.lastStart = Date.now()
        this.running++

        let p
        try { p = Promise.resolve(job.task()) } catch (e) { p = Promise.reject(e) }

        // Se libera el turno ANTES de avisar a quien pidió la tarea: cuando su `await` continúa,
        // las estadísticas y la cola ya están al día.
        const release = () => {
            state.running--
            this.running--
            if (!state.pending.length && !state.running) this.keys.delete(key)
            this.#pump()
        }
        p.then(
            (value) => { release(); job.resolve(value) },
            (error) => { release(); job.reject(error) }
        )
    }
}

/** Limita a `n` tareas simultáneas. `limiter.run(tarea)`. */
export function createLimiter(n = 1) {
    const q = new KeyedQueue({ concurrency: n })
    return { run: (task) => q.run('*', task), stats: () => q.stats() }
}
