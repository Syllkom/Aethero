// ./core/library/groupCache.js
const FRESH_TTL = 5 * 60 * 1000
const STALE_TTL = 15 * 60 * 1000
const MAX_ENTRIES = 500

export class GroupCache {
    constructor({ freshTtl = FRESH_TTL, staleTtl = STALE_TTL, max = MAX_ENTRIES } = {}) {
        this.freshTtl = freshTtl
        this.staleTtl = staleTtl
        this.max = max
        this.map = new Map()
        this.inflight = new Map()
    }

    get(jid) {
        const entry = this.map.get(jid)
        if (!entry) return undefined
        const age = Date.now() - entry.time
        if (age > this.staleTtl) {
            this.map.delete(jid)
            return undefined
        }
        return { data: entry.data, age, fresh: age <= this.freshTtl }
    }

    peekFresh(jid) {
        const hit = this.get(jid)
        return hit?.fresh ? hit.data : undefined
    }

    set(jid, data) {
        if (!jid || !data) return
        this.map.delete(jid)
        this.map.set(jid, { data, time: Date.now() })
        if (this.map.size > this.max) {
            const oldest = this.map.keys().next().value
            this.map.delete(oldest)
        }
    }

    delete(jid) {
        this.map.delete(jid)
    }

    load(jid, loader) {
        const pending = this.inflight.get(jid)
        if (pending) return pending
        const p = Promise.resolve()
            .then(loader)
            .finally(() => this.inflight.delete(jid))
        this.inflight.set(jid, p)
        return p
    }
}

const caches = new WeakMap()

export function getGroupCache(sock) {
    if (!sock || (typeof sock !== 'object' && typeof sock !== 'function')) return new GroupCache()
    let cache = caches.get(sock)
    if (!cache) {
        cache = new GroupCache()
        caches.set(sock, cache)
    }
    return cache
}

export function registerGroupCache(sock, cache) {
    if (sock && cache) caches.set(sock, cache)
    return cache
}
