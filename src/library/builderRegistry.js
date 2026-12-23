// ./library/builderRegistry.js
//
// Registro de builders de `sock.sendMessage`: cada uno declara qué claves de `content` lo
// activan (`{ invoice: … }`) y cómo se envía. Un plugin puede añadir el suyo con
// `sock.builders.register(…)`.
//
// Reglas:
//  - Gana el primer builder registrado cuyo `match` acepte el contenido
//    (el orden de registro es el orden de prioridad).
//  - `register` con un nombre ya existente lo reemplaza conservando su posición.
//  - Un builder de tipo `relay` devuelve `{ message, nodes }` y el registro lo
//    envía con `relayMessage` (mezclando los nodos globales de sendMessage).
//  - Un builder de tipo `custom` recibe todo el contexto y decide cómo enviar.

const entries = []

const isFn = (v) => typeof v === 'function'

const makeMatch = (def) => {
    if (isFn(def.match)) return def.match
    const keys = Array.isArray(def.keys) ? def.keys : (def.keys ? [def.keys] : [])
    if (!keys.length) throw new TypeError(`Builder "${def.name}": define "keys" o "match"`)
    return (content) => {
        for (const key of keys) {
            if (content?.[key]) return { data: content[key], key }
        }
        return null
    }
}

/**
 * Registra (o reemplaza) un builder.
 *
 * @param {object}   def
 * @param {string}   def.name        Identificador único (p. ej. 'audioSticker').
 * @param {string|string[]} [def.keys]  Claves de `content` que lo activan. Gana la primera con valor verdadero.
 * @param {Function} [def.match]     Alternativa a `keys`: `(content) => ({ data }) | null | false`.
 * @param {'relay'|'custom'} [def.kind='relay']
 * @param {Function} [def.build]     relay:  `(sock, jid, data, options) => { message, nodes }`
 * @param {Function} [def.run]       custom: `(ctx) => any`, con ctx = { sock, jid, data, content, options, msgId, globalNodes, mergeNodes }
 * @param {string}   [def.description]
 */
export function registerBuilder(def) {
    if (!def || typeof def !== 'object') throw new TypeError('registerBuilder: se esperaba un objeto')
    if (!def.name || typeof def.name !== 'string') throw new TypeError('registerBuilder: "name" es obligatorio')

    const kind = def.kind ?? 'relay'
    if (kind !== 'relay' && kind !== 'custom') throw new TypeError(`Builder "${def.name}": kind debe ser 'relay' o 'custom'`)
    if (kind === 'relay' && !isFn(def.build)) throw new TypeError(`Builder "${def.name}": falta build()`)
    if (kind === 'custom' && !isFn(def.run)) throw new TypeError(`Builder "${def.name}": falta run()`)

    const entry = {
        name: def.name,
        kind,
        keys: Array.isArray(def.keys) ? [...def.keys] : (def.keys ? [def.keys] : []),
        description: def.description || '',
        match: makeMatch(def),
        build: def.build,
        run: def.run
    }

    const at = entries.findIndex(e => e.name === def.name)
    if (at >= 0) entries[at] = entry
    else entries.push(entry)
    return entry
}

/** Elimina un builder. Devuelve `true` si existía. */
export function unregisterBuilder(name) {
    const at = entries.findIndex(e => e.name === name)
    if (at < 0) return false
    entries.splice(at, 1)
    return true
}

/** Lista los builders en orden de prioridad (solo datos, sin funciones). */
export function listBuilders() {
    return entries.map(({ name, kind, keys, description }) => ({ name, kind, keys: [...keys], description }))
}

/** Busca el builder que corresponde a `content`. Devuelve `{ entry, data, key }` o `null`. */
export function resolveBuilder(content) {
    if (content === null || content === undefined) return null
    for (const entry of entries) {
        const hit = entry.match(content)
        if (hit) return { entry, data: hit.data, key: hit.key }
    }
    return null
}

/**
 * Envía `content` con el builder que corresponda.
 * Devuelve `{ handled: false }` si ninguno aplica (sendMessage sigue con el envío normal).
 */
export async function dispatchBuilder(ctx) {
    const hit = resolveBuilder(ctx.content)
    if (!hit) return { handled: false }

    const { entry, data } = hit
    const full = { ...ctx, data }

    if (entry.kind === 'custom') {
        return { handled: true, result: await entry.run(full) }
    }

    const { message, nodes } = await entry.build(ctx.sock, ctx.jid, data, ctx.options)
    const result = await ctx.sock.relayMessage(ctx.jid, message, {
        messageId: ctx.msgId,
        additionalNodes: ctx.mergeNodes(nodes)
    })
    return { handled: true, result }
}
