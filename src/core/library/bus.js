// ./core/library/bus.js
//
// Bus de eventos tipado del framework. Es ADITIVO: no reemplaza handlers ni plugins, solo
// permite que varias piezas reaccionen a lo que pasa (conexión, mensajes, llamadas, errores)
// sin tocar main.js. Los nombres están registrados: `on`/`emit` con un nombre desconocido lanza
// error (un typo no se queda callado). Un listener que falla NUNCA rompe a quien emite.
//
//   const off = bus.on('message.received', (m) => …, { owner: 'mi-plugin' })
//   bus.offAll('mi-plugin')          // al recargar un plugin en caliente
//   await bus.emit('call.offer', { from, id })

/** Eventos conocidos y qué lleva cada uno (documentación + validación del nombre). */
export const EVENTS = Object.freeze({
    'bot.open':         'Conexión principal abierta. Payload: { sock }',
    'bot.close':        'Conexión principal cerrada o reiniciando. Payload: { update }',
    'message.received': 'Mensaje ya construido, antes de los handlers. Payload: { m }',
    'call.offer':       'Llamada entrante. Payload: { id, from }',
    'plugin.error':     'Un plugin lanzó una excepción. Payload: { plugin, error, m }',
    'subbot.open':      'Un sub-bot conectó. Payload: { id }',
    'subbot.close':     'Un sub-bot se cerró. Payload: { id, statusCode, loggedOut }',
    'bus.error':        'Un listener lanzó. Payload: { event, error, owner }'
})

export class EventBus {
    #listeners = new Map()
    #events

    constructor(events = EVENTS) { this.#events = events }

    #check(name) {
        if (!(name in this.#events)) {
            throw new Error(`Evento desconocido "${name}". Conocidos: ${Object.keys(this.#events).join(', ')}`)
        }
    }

    /** @returns {() => void} función para desuscribirse */
    on(name, fn, { owner = null, once = false } = {}) {
        this.#check(name)
        if (typeof fn !== 'function') throw new TypeError('El listener debe ser una función')
        const entry = { fn, owner, once }
        if (!this.#listeners.has(name)) this.#listeners.set(name, new Set())
        this.#listeners.get(name).add(entry)
        return () => this.#listeners.get(name)?.delete(entry)
    }

    once(name, fn, opts = {}) { return this.on(name, fn, { ...opts, once: true }) }

    off(name, fn) {
        this.#check(name)
        for (const e of this.#listeners.get(name) ?? []) if (e.fn === fn) this.#listeners.get(name).delete(e)
    }

    /** Quita todos los listeners de un dueño (recarga en caliente de plugins). */
    offAll(owner) {
        let n = 0
        for (const set of this.#listeners.values()) {
            for (const e of [...set]) if (e.owner === owner) { set.delete(e); n++ }
        }
        return n
    }

    listenerCount(name) { this.#check(name); return this.#listeners.get(name)?.size ?? 0 }
    names() { return Object.keys(this.#events) }

    /** Ejecuta los listeners en orden de registro, esperando a cada uno. Devuelve cuántos corrieron. */
    async emit(name, payload) {
        this.#check(name)
        const set = this.#listeners.get(name)
        if (!set?.size) return 0
        let ran = 0
        for (const e of [...set]) {
            if (e.once) set.delete(e)
            ran++
            try { await e.fn(payload) } catch (error) {
                if (name === 'bus.error') { console.error('[bus] fallo en listener de bus.error:', error); continue }
                await this.emit('bus.error', { event: name, error, owner: e.owner }).catch(() => {})
                if (!this.listenerCount('bus.error')) console.error(`[bus] listener de "${name}" falló:`, error)
            }
        }
        return ran
    }
}

export const createBus = (events) => new EventBus(events)
