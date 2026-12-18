// ./core/library/pairing.js
const PIN_LENGTH = 8
const RETRY_DELAYS = [2000, 4000, 8000, 15000]

let lastPin = null

export const isValidPin = (code) => typeof code === 'string' && code.length === PIN_LENGTH
export const formatPin = (code) => code.match(/.{1,4}/g)?.join('-') ?? code
export const resetPinMemory = () => { lastPin = null }

export const isPaired = (creds) =>
    Boolean(creds?.registered || creds?.account || creds?.signalIdentities?.length)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const socketIsOpen = (sock) => {
    const open = sock?.ws?.isOpen
    return typeof open === 'boolean' ? open : true
}

export async function requestPin({
    sock,
    phone,
    code = null,
    retryDelays = RETRY_DELAYS,
    log = console.log,
    wait = sleep,
    stop = () => false
}) {
    let wanted = isValidPin(code) ? code : null
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        if (stop()) return null
        try {
            const pin = await sock.requestPairingCode(phone, wanted)
            if (pin) return pin
        } catch (err) {
            const last = attempt === retryDelays.length
            const detail = err?.message || String(err)
            if (wanted && (err?.data === 400 || /bad-request/i.test(detail))) {
                log('[pairing] WhatsApp rechazó reutilizar el código; se generará uno nuevo.')
                wanted = null
            }
            if (last || stop() || !socketIsOpen(sock)) {
                log(`[pairing] No se pudo pedir el código: ${detail}`)
                return null
            }
            log(`[pairing] No se pudo pedir el código (${detail}). Reintentando en ${retryDelays[attempt] / 1000}s...`)
            await wait(retryDelays[attempt])
        }
    }
    return null
}

export function createPinFlow({
    sock,
    creds,
    phone,
    customCode = null,
    emit,
    log = console.log,
    fallbackMs = 25000,
    retryDelays,
    wait
}) {
    let started = false
    let disposed = false
    let timer = null

    const start = async () => {
        if (started || disposed) return null
        started = true
        clearTimeout(timer)

        const reuse = [customCode, creds?.pairingCode, lastPin].find(isValidPin) ?? null
        const pin = await requestPin({
            sock,
            phone,
            code: reuse,
            retryDelays,
            log,
            wait,
            stop: () => disposed
        })

        if (disposed || !pin) return null
        lastPin = pin
        emit({ pin, formatted: formatPin(pin), reused: Boolean(reuse) && pin === reuse })
        return pin
    }

    if (fallbackMs > 0) {
        timer = setTimeout(() => { void start() }, fallbackMs)
        timer.unref?.()
    }

    return {
        start,
        dispose() {
            disposed = true
            clearTimeout(timer)
        }
    }
}
