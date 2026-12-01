// ./core/library/ownEcho.js
const TTL = 5 * 60 * 1000
const MAX = 5000
const sent = new Map()

const prune = (now = Date.now()) => {
    for (const [id, at] of sent) {
        if (now - at > TTL) sent.delete(id)
        else break
    }
    while (sent.size > MAX) sent.delete(sent.keys().next().value)
}

export const markSent = (id) => {
    if (!id || typeof id !== 'string') return
    sent.delete(id)
    sent.set(id, Date.now())
    prune()
}

export const isOwnEcho = (id) => {
    if (!id) return false
    const at = sent.get(id)
    if (!at) return false
    if (Date.now() - at > TTL) {
        sent.delete(id)
        return false
    }
    return true
}

export const isStale = (timestamp, maxAgeSec = 120) => {
    const t = Number(timestamp?.toNumber ? timestamp.toNumber() : timestamp)
    if (!t) return false
    return Date.now() / 1000 - t > maxAgeSec
}
