// ./src/core/library/outbox.js
//
// Cola de salida: ordena (y opcionalmente espacia) lo que el bot envía a cada chat.
// DESACTIVADA por defecto. Se activa con `global.config.outbox`:
//
//   outbox: { enabled: true, perChat: 1, global: 10, minIntervalMs: 0 }
//
// Los envíos a un mismo chat salen en orden aunque el plugin no use `await`.
// Contrapartida: un envío lento retrasa los siguientes del MISMO chat.
//
// Solo se encola la llamada de más afuera: `sendMessage` → builder → `relayMessage` no se encola
// dos veces (si no, un chat con `perChat: 1` se bloquearía a sí mismo).

import { AsyncLocalStorage } from 'node:async_hooks'
import { KeyedQueue } from './queue.js'

const inside = new AsyncLocalStorage()

export function installOutbox(sock, { perChat = 1, global: globalLimit = 10, minIntervalMs = 0 } = {}) {
    if (sock.outbox) return sock.outbox

    const queue = new KeyedQueue({ concurrency: perChat, globalConcurrency: globalLimit, minIntervalMs })

    const wrap = (original) => function (jid, ...rest) {
        if (inside.getStore()) return original.call(this, jid, ...rest)          // llamada interna: sin cola
        return queue.run(jid, () => inside.run(true, () => original.call(this, jid, ...rest)))
    }

    sock.sendMessage = wrap(sock.sendMessage)
    sock.relayMessage = wrap(sock.relayMessage)
    sock.outbox = { queue, stats: () => queue.stats() }
    return sock.outbox
}
