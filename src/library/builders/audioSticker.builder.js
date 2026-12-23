import { proto } from '@whiskeysockets/baileys'
import crypto from 'crypto'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { spawn } from 'child_process'
import { getFFmpegPath } from '../media/ffmpegResolver.js'
import { withFFmpeg } from '../media/ffmpegPool.js'

const RAW_FIELDS = Symbol.for('aethero.protoRawFields')
const ENCODE_PATCHED = Symbol.for('aethero.protoEncodePatched')

function installRawFieldsEncoder() {
    if (proto.Message.encode[ENCODE_PATCHED]) return

    const original = proto.Message.encode
    const patched = function (message, writer) {
        const out = original.call(this, message, writer)
        const raw = message?.[RAW_FIELDS]
        if (raw) {
            for (const [field, body] of raw) out.uint32(field * 8 + 2).bytes(body)
        }
        return out
    }
    patched[ENCODE_PATCHED] = true
    proto.Message.encode = patched
}

const varint = (n) => {
    const out = []
    while (n > 127) {
        out.push((n % 128) | 128)
        n = Math.floor(n / 128)
    }
    out.push(n)
    return Buffer.from(out)
}

const ld = (field, body) => Buffer.concat([varint(field * 8 + 2), varint(body.length), body])

const mediaDomainInfo = (mediaKey) => ld(74, Buffer.concat([Buffer.from([0x08, 0x01]), ld(2, mediaKey)]))

async function toBuffer(src, label) {
    if (Buffer.isBuffer(src)) return src
    if (typeof src !== 'string' || !src) throw new TypeError(`audioSticker.${label} must be a Buffer, URL or path`)
    if (/^https?:\/\//i.test(src)) {
        const res = await fetch(src)
        if (!res.ok) throw new Error(`audioSticker.${label}: HTTP ${res.status}`)
        return Buffer.from(await res.arrayBuffer())
    }
    return fs.readFile(src)
}

function runFFmpeg(args, input, timeoutMs = 60000) {
    return withFFmpeg(() => new Promise((resolve, reject) => {
        const proc = spawn(getFFmpegPath(), args)
        const out = []
        let err = ''
        const timer = setTimeout(() => {
            proc.kill('SIGKILL')
            reject(new Error('ffmpeg timeout'))
        }, timeoutMs)

        proc.stdout.on('data', (d) => out.push(d))
        proc.stderr.on('data', (d) => { err += d })
        proc.on('error', (e) => { clearTimeout(timer); reject(e) })
        proc.on('close', (code) => {
            clearTimeout(timer)
            if (code !== 0) return reject(new Error(`ffmpeg: ${err.slice(-300)}`))
            resolve(Buffer.concat(out))
        })
        proc.stdin.on('error', () => {})
        proc.stdin.end(input)
    }))
}

// ── Ogg/Opus al estilo WhatsApp ─────────────────────────────────────────────────────────────
// Una nota de voz real de WhatsApp es: OpusHead + OpusTags (vendor "WhatsApp", 0 comentarios),
// serial 0, paquetes de 120 ms y páginas al estilo libogg (~4 KB). El ogg que genera ffmpeg es válido
// pero distinto (vendor Lavf, comentario encoder=, serial aleatorio, páginas de 1 s, paquetes de 20 ms),
// y el reproductor de audio-stickers no lo acepta, así que se reempaqueta con la forma de WhatsApp.

const OGG_CRC = (() => {
    const table = new Uint32Array(256)
    for (let i = 0; i < 256; i++) {
        let r = (i << 24) >>> 0
        for (let j = 0; j < 8; j++) r = ((r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1)) >>> 0
        table[i] = r
    }
    return table
})()

const oggCrc = (buf) => {
    let crc = 0
    for (let i = 0; i < buf.length; i++) crc = ((crc << 8) ^ OGG_CRC[((crc >>> 24) ^ buf[i]) & 0xff]) >>> 0
    return crc
}

// Paquetes de un ogg (incluye OpusHead y OpusTags) y granule de la última página.
function oggPackets(buf) {
    const packets = []
    let pos = 0
    let partial = []
    let lastGranule = 0n
    while (pos + 27 <= buf.length && buf.toString('ascii', pos, pos + 4) === 'OggS') {
        const nseg = buf[pos + 26]
        lastGranule = buf.readBigInt64LE(pos + 6)
        let offset = pos + 27 + nseg
        for (let i = 0; i < nseg; i++) {
            const len = buf[pos + 27 + i]
            partial.push(buf.subarray(offset, offset + len))
            offset += len
            if (len < 255) {
                packets.push(Buffer.concat(partial))
                partial = []
            }
        }
        pos = offset
    }
    return { packets, lastGranule }
}

// Muestras (a 48 kHz) que dura un paquete Opus, según su byte TOC.
function opusPacketSamples(pkt) {
    if (!pkt.length) return 0
    const config = pkt[0] >> 3
    const code = pkt[0] & 3
    let ms
    if (config < 12) ms = [10, 20, 40, 60][config % 4]
    else if (config < 16) ms = [10, 20][config % 2]
    else ms = [2.5, 5, 10, 20][config % 4]
    const frames = code === 0 ? 1 : code === 3 ? (pkt[1] & 0x3f) : 2
    return Math.round(ms * 48 * frames)
}

function oggPage(packets, { flags = 0, granule = 0n, seq = 0, serial = 0 }) {
    const segments = []
    for (const p of packets) {
        for (let n = p.length; n >= 255; n -= 255) segments.push(255)
        segments.push(p.length % 255)
    }
    const header = Buffer.alloc(27 + segments.length)
    header.write('OggS', 0, 'ascii')
    header[5] = flags
    header.writeBigInt64LE(BigInt(granule), 6)
    header.writeUInt32LE(serial, 14)
    header.writeUInt32LE(seq, 18)
    header[26] = segments.length
    segments.forEach((v, i) => { header[27 + i] = v })
    const page = Buffer.concat([header, ...packets])
    page.writeUInt32LE(oggCrc(page), 22)
    return page
}

export function normalizeOpusOgg(raw) {
    const { packets, lastGranule } = oggPackets(raw)
    if (packets.length < 3 || packets[0].toString('ascii', 0, 8) !== 'OpusHead') throw new Error('Invalid Ogg/Opus')

    const head = packets[0]
    const preSkip = head.readUInt16LE(10)
    const vendor = Buffer.from('WhatsApp')
    const tags = Buffer.alloc(8 + 4 + vendor.length + 4)
    tags.write('OpusTags', 0, 'ascii')
    tags.writeUInt32LE(vendor.length, 8)
    vendor.copy(tags, 12)
    tags.writeUInt32LE(0, 12 + vendor.length)

    const pages = [
        oggPage([head], { flags: 0x02, seq: 0 }),
        oggPage([tags], { seq: 1 })
    ]

    const data = packets.slice(2)
    let seq = 2
    let group = []
    let groupBytes = 0
    let groupSegments = 0
    let samples = preSkip

    const flush = (last) => {
        if (!group.length) return
        pages.push(oggPage(group, {
            flags: last ? 0x04 : 0,
            granule: last ? lastGranule : BigInt(samples),
            seq: seq++
        }))
        group = []
        groupBytes = 0
        groupSegments = 0
    }

    data.forEach((pkt, index) => {
        const segs = Math.floor(pkt.length / 255) + 1
        if (groupSegments + segs > 255) flush(false)
        group.push(pkt)
        groupBytes += pkt.length
        groupSegments += segs
        samples += opusPacketSamples(pkt)
        if (index === data.length - 1) flush(true)
        else if (groupBytes > 4096) flush(false)
    })

    return Buffer.concat(pages)
}

const toOpus = async (input, seconds) => normalizeOpusOgg(await runFFmpeg([
    '-v', 'error', '-i', 'pipe:0', '-vn', '-map_metadata', '-1',
    ...(seconds > 0 ? ['-t', String(seconds)] : []),
    '-c:a', 'libopus', '-b:a', '40k', '-application', 'audio', '-frame_duration', '120',
    '-ar', '48000', '-ac', '1', '-f', 'ogg', 'pipe:1'
], input))

const toWebp = (input) => runFFmpeg([
    '-v', 'error', '-i', 'pipe:0', '-frames:v', '1',
    '-vf', 'format=rgba,scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
    '-c:v', 'libwebp', '-f', 'webp', 'pipe:1'
], input)

function parseWebp(b) {
    if (b.length < 30 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WEBP') {
        throw new Error('Invalid WebP')
    }
    const chunk = b.toString('ascii', 12, 16)
    if (chunk === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff, isAnimated: false }
    if (chunk === 'VP8L') {
        return {
            width: 1 + (b[21] | ((b[22] & 0x3f) << 8)),
            height: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)),
            isAnimated: false
        }
    }
    if (chunk === 'VP8X') {
        return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3), isAnimated: (b[20] & 2) !== 0 }
    }
    throw new Error('Unsupported WebP chunk')
}

// Duración (s) de un ogg/opus a partir del granule de la última página y el pre-skip de OpusHead.
function oggOpusSeconds(buf) {
    try {
        const head = buf.indexOf('OpusHead')
        const preSkip = head >= 0 ? buf.readUInt16LE(head + 10) : 0
        const last = buf.lastIndexOf('OggS')
        if (last < 0) return 0
        const granule = Number(buf.readBigUInt64LE(last + 6))
        const seconds = (granule - preSkip) / 48000
        return seconds > 0 ? Math.max(1, Math.round(seconds)) : 0
    } catch {
        return 0
    }
}

const HKDF_INFO = { audio: 'WhatsApp Audio Keys', sticker: 'WhatsApp Image Keys' }

async function encryptAndUpload(sock, plain, kind) {
    const mediaKey = crypto.randomBytes(32)
    const keys = Buffer.from(crypto.hkdfSync('sha256', mediaKey, Buffer.alloc(32), HKDF_INFO[kind], 112))
    const iv = keys.subarray(0, 16)

    const cipher = crypto.createCipheriv('aes-256-cbc', keys.subarray(16, 48), iv)
    const enc = Buffer.concat([cipher.update(plain), cipher.final()])
    const mac = crypto.createHmac('sha256', keys.subarray(48, 80)).update(iv).update(enc).digest().subarray(0, 10)

    const file = Buffer.concat([enc, mac])
    const fileEncSha256 = crypto.createHash('sha256').update(file).digest()

    // os.tmpdir() y no storage/temp: el recolector de basura vacía esa carpeta cada 60 s.
    const tmp = path.join(os.tmpdir(), `as-${kind}-${crypto.randomBytes(8).toString('hex')}.enc`)
    await fs.writeFile(tmp, file)

    try {
        const res = await sock.waUploadToServer(tmp, { fileEncSha256B64: fileEncSha256.toString('base64'), mediaType: kind })
        if (!res?.directPath) throw new Error(`${kind} upload returned no directPath`)

        return {
            url: res.mediaUrl || `https://mmg.whatsapp.net${res.directPath}`,
            directPath: res.directPath,
            mediaKey,
            fileEncSha256,
            fileSha256: crypto.createHash('sha256').update(plain).digest(),
            fileLength: plain.length,
            mediaKeyTimestamp: Math.floor(Date.now() / 1000)
        }
    } finally {
        fs.unlink(tmp).catch(() => {})
    }
}

export async function buildAudioSticker(sock, jid, data = {}) {
    if (!data || typeof data !== 'object') throw new TypeError('audioSticker must be an object')
    if (!data.audio) throw new TypeError('audioSticker.audio is required')
    if (!data.sticker) throw new TypeError('audioSticker.sticker is required')

    installRawFieldsEncoder()

    const audioInput = await toBuffer(data.audio, 'audio')
    const isOgg = audioInput.subarray(0, 4).toString('ascii') === 'OggS'
    // maxSeconds: recorta el audio (p. ej. a la duración del sticker animado). Sin él, un ogg se envía tal cual.
    const maxSeconds = Number(data.maxSeconds) > 0 ? Number(data.maxSeconds) : 0
    const audioBuf = (isOgg && !maxSeconds) ? audioInput : await toOpus(audioInput, maxSeconds)
    const audioMime = 'audio/ogg; codecs=opus'

    const stickerInput = await toBuffer(data.sticker, 'sticker')
    let stickerBuf = stickerInput
    let webp
    try { webp = parseWebp(stickerInput) } catch { webp = null }
    if (!webp?.isAnimated) {
        stickerBuf = await toWebp(stickerInput)
        webp = parseWebp(stickerBuf)
    }

    const [a, s] = await Promise.all([
        encryptAndUpload(sock, audioBuf, 'audio'),
        encryptAndUpload(sock, stickerBuf, 'sticker')
    ])

    const audioBytes = Buffer.concat([
        Buffer.from(proto.Message.AudioMessage.encode(proto.Message.AudioMessage.create({
            url: a.url,
            mimetype: audioMime,
            fileSha256: a.fileSha256,
            fileEncSha256: a.fileEncSha256,
            fileLength: a.fileLength,
            seconds: oggOpusSeconds(audioBuf) || undefined,
            mediaKey: a.mediaKey,
            directPath: a.directPath,
            mediaKeyTimestamp: a.mediaKeyTimestamp
        })).finish()),
        ld(17, mediaDomainInfo(a.mediaKey))
    ])

    const stickerBase = Buffer.concat([
        Buffer.from(proto.Message.StickerMessage.encode(proto.Message.StickerMessage.create({
            url: s.url,
            fileSha256: s.fileSha256,
            fileEncSha256: s.fileEncSha256,
            mediaKey: s.mediaKey,
            mimetype: 'image/webp',
            height: webp.height,
            width: webp.width,
            directPath: s.directPath,
            fileLength: s.fileLength,
            mediaKeyTimestamp: s.mediaKeyTimestamp,
            isAnimated: webp.isAnimated,
            stickerSentTs: Date.now()
        })).finish()),
        ld(17, Buffer.concat([mediaDomainInfo(s.mediaKey), ld(82, varint(13001))]))
    ])

    const futureProofBody = ld(1, ld(26, Buffer.concat([stickerBase, ld(26, audioBytes)])))

    const message = proto.Message.create({
        messageContextInfo: { messageSecret: crypto.randomBytes(32) }
    })
    message[RAW_FIELDS] = [[134, futureProofBody]]

    return {
        message,
        nodes: [],
        info: {
            audio: { mimetype: audioMime, size: audioBuf.length, seconds: oggOpusSeconds(audioBuf) },
            sticker: { mimetype: 'image/webp', width: webp.width, height: webp.height, isAnimated: webp.isAnimated }
        }
    }
}
