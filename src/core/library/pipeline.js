// ./core/library/pipeline.js
// Pipeline de mensajes compartido por el bot principal y los sub-bots.

import { resolveMessage } from './message.js'
import { isOwnEcho, isStale } from './ownEcho.js'

/** `51999@s.whatsapp.net`, `51999:3@s.whatsapp.net`, `51999@c.us` → `51999@s.whatsapp.net`; `77:2@lid` → `77@lid`. */
export function normalizeJid(jid) {
    if (typeof jid !== 'string' || !jid) return ''
    const [user, server = ''] = jid.split('@')
    return `${user.split(':')[0]}@${server === 'c.us' ? 's.whatsapp.net' : server}`
}

/** ¿Es el mismo usuario, ignorando el sufijo de dispositivo? (`a` y `b` pueden ser JID de teléfono o lid). */
export function isSameUser(a, b) {
    const x = normalizeJid(a), y = normalizeJid(b)
    return Boolean(x) && x === y
}

/** `true` si el mensaje no debe entrar al pipeline. */
export function shouldIgnore(rawMessage, upsertType) {
    if (!rawMessage) return true
    if (rawMessage.key?.fromMe && isOwnEcho(rawMessage.key.id)) return true
    if (upsertType === 'append' && isStale(rawMessage.messageTimestamp)) return true
    return false
}

/**
 * Construye `m` a partir del mensaje crudo de Baileys.
 *
 * @param {object} rawMessage
 * @param {object} opts
 * @param {object} opts.sock                    Socket que recibió el mensaje (se usa para saber quién es "el bot").
 * @param {(ctx:{remoteJid:string,quotedId:string,participant:string})=>Promise<object|null>} [opts.loadQuoted]
 *        Recupera el mensaje citado completo desde el historial. Sin él, `m.quoted`
 *        se arma solo con lo que trae la cita (comportamiento de los sub-bots).
 */
export async function buildMessage(rawMessage, { sock, loadQuoted } = {}) {
    const message = resolveMessage(rawMessage.message)

    const m = {
        key: rawMessage.key,
        message: rawMessage.message,
        get raw() { return rawMessage },
        id: rawMessage.key.id,
        category: message.category,
        type: message.type,

        get messageData() { return message.messageData },
        contextInfo: message.messageData?.contextInfo,
        messageTimestamp: rawMessage.messageTimestamp,
        broadcast: rawMessage.broadcast,
        pushName: rawMessage.pushName
    }

    if (m.contextInfo?.quotedMessage) {
        const quotedId = m.contextInfo.stanzaId
        const remoteJid = m.contextInfo.remoteJid || m.raw.key.remoteJid
        const participant = m.contextInfo.participant || remoteJid
        const fromMe = isSameUser(participant, sock?.user?.id) || isSameUser(participant, sock?.user?.lid)

        let fullRaw = null
        if (typeof loadQuoted === 'function') {
            try { fullRaw = await loadQuoted({ remoteJid, quotedId, participant }) || null } catch {}
        }

        const quotedKey = { remoteJid, fromMe, id: quotedId, participant }
        const realMessagePayload = fullRaw?.message || m.contextInfo.quotedMessage
        const quoted = resolveMessage(realMessagePayload)

        m.quoted = {
            key: quotedKey,
            id: quotedId,
            type: quoted.type,
            category: quoted.category,
            get messageData() { return quoted.messageData },
            contextInfo: quoted.messageData?.contextInfo || m.contextInfo,
            quotedType: m.contextInfo?.quotedType,

            message: realMessagePayload,
            quotedMessage: m.contextInfo.quotedMessage,
            rawMessage: fullRaw?.message || m.contextInfo.quotedMessage,
            raw: fullRaw || { key: quotedKey, message: m.contextInfo.quotedMessage },
            ...(loadQuoted ? { fullRaw } : {}),
            fakeObj: { key: quotedKey, message: realMessagePayload }
        }
    }

    return m
}

/** Handlers ordenados por `priority` (sin prioridad = al final). No modifica el arreglo original. */
export function sortHandlers(handlers) {
    return [...handlers].sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity))
}

/**
 * Ejecuta los handlers sobre `m`.
 *
 * @param {object} m
 * @param {object} opts
 * @param {Array}  opts.handlers          Handlers ya ordenados (ver `sortHandlers`).
 * @param {()=>object|null} opts.getSock  Devuelve el socket actual; si es `null` el pipeline se detiene
 *                                        (el bot principal puede perder el socket a mitad de camino al reconectar).
 * @param {object} [opts.args]            Argumentos extra para cada handler (`modules`, `conn`…).
 * @returns {Promise<{ ended: boolean }>} `ended` indica si algún handler pidió cortar la cadena.
 */
export async function runHandlers(m, { handlers, getSock, args = {} }) {
    const control = { end: false }
    for (const handler of handlers) {
        const sock = getSock()
        if (control.end || !sock) break
        await handler.script.call(m, { sock, control, ...args })
    }
    return { ended: control.end }
}
