// ./core/library/safeUrl.js
import dns from 'node:dns'
import net from 'node:net'
import got from 'got'

export const isPrivateIp = (ip) => {
    if (!ip) return true
    const mapped = ip.toLowerCase().match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
    if (mapped) ip = mapped[1]

    if (net.isIPv4(ip)) {
        const [a, b] = ip.split('.').map(Number)
        return a === 0 || a === 10 || a === 127
            || (a === 100 && b >= 64 && b <= 127)   // CGNAT
            || (a === 169 && b === 254)              // link-local / metadatos cloud
            || (a === 172 && b >= 16 && b <= 31)
            || (a === 192 && b === 168)
            || (a === 192 && b === 0)
            || (a === 198 && (b === 18 || b === 19))
            || a >= 224                              // multicast / reservado
    }
    if (net.isIPv6(ip)) {
        const v = ip.toLowerCase()
        return v === '::' || v === '::1'
            || v.startsWith('fc') || v.startsWith('fd')       // ULA
            || /^fe[89ab]/.test(v)                             // link-local
            || v.startsWith('ff')                              // multicast
    }
    return true
}

const safeLookup = (hostname, options, callback) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return callback(err)
        const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: 4 }]
        if (!list.length || list.some(a => isPrivateIp(a.address))) {
            return callback(new Error('Direccion no permitida (red privada o local).'))
        }
        if (options?.all) return callback(null, list)
        callback(null, list[0].address, list[0].family)
    })
}

export const assertPublicUrl = (input) => {
    let url
    try { url = new URL(input) } catch { throw new Error('URL invalida.') }
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Solo se permiten URLs http/https.')
    if (url.username || url.password) throw new Error('URL con credenciales no permitida.')
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
        throw new Error('Direccion no permitida (red privada o local).')
    }
    if (net.isIP(host) && isPrivateIp(host)) throw new Error('Direccion no permitida (red privada o local).')
    return url
}

export const safeDownload = async (input, { maxBytes = 25 * 1024 * 1024, timeout = 20000, maxRedirects = 3, headers } = {}) => {
    let url = assertPublicUrl(input)

    for (let hop = 0; hop <= maxRedirects; hop++) {
        const stream = got.stream(url, {
            timeout: { request: timeout },
            followRedirect: false,
            retry: { limit: 0 },
            dnsLookup: safeLookup,
            headers
        })

        const result = await new Promise((resolve, reject) => {
            const chunks = []
            let size = 0
            let response
            stream.on('response', (res) => {
                response = res
                const len = Number(res.headers['content-length'])
                if (len > maxBytes) stream.destroy(new Error('El archivo supera el tamano maximo permitido.'))
            })
            stream.on('data', (chunk) => {
                size += chunk.length
                if (size > maxBytes) return stream.destroy(new Error('El archivo supera el tamano maximo permitido.'))
                chunks.push(chunk)
            })
            stream.on('error', reject)
            stream.on('end', () => resolve({ response, buffer: Buffer.concat(chunks) }))
        })

        const { response, buffer } = result
        const status = response?.statusCode
        if (status >= 300 && status < 400 && response.headers.location) {
            url = assertPublicUrl(new URL(response.headers.location, url).href)
            continue
        }
        if (status >= 400) throw new Error(`La URL respondio con error HTTP ${status}.`)
        return { buffer, headers: response.headers, url: url.href }
    }
    throw new Error('Demasiadas redirecciones.')
}
